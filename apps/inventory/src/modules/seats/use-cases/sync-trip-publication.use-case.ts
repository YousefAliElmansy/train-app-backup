import { Injectable, Logger } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';

import { CatalogLayoutSeam } from '../seams/catalog-layout.seam';
import { LayoutDiffHelper, OccupiedSeatRecord } from '../helpers/layout-diff.helper';
import { IdempotentConsumer, InboxService } from 'libs/inbox/src';
import { OutboxEvent, OutboxStatus } from 'libs/outbox/src';

export interface TripStopInput {
    idx: number;
    stationId: string;
    departsAt: string | null;
}

export interface TripPublishedPayload {
    eventId?: string;
    messageId?: string;
    tripId: string;
    scheduleId?: string;
    serviceDate?: string;
    publicationVersion?: number;
    layoutId?: string;
    layoutVersion?: number;
    stops?: TripStopInput[];
    correlationId?: string;
}

export class OccupiedSeatRemovalRefusedError extends Error {
    constructor(
        public readonly tripId: string,
        public readonly publicationVersion: number,
        public readonly removedSeats: OccupiedSeatRecord[],
    ) {
        super(
            `Refused re-publication v${publicationVersion} for trip ${tripId}: would remove ${removedSeats.length} occupied seat(s)`,
        );
        this.name = 'OccupiedSeatRemovalRefusedError';
    }
}

@Injectable()
export class SyncTripPublicationUseCase {
    private readonly logger = new Logger(SyncTripPublicationUseCase.name);

    constructor(
        public readonly dataSource: DataSource,
        public readonly inboxService: InboxService,
        private readonly layoutSeam: CatalogLayoutSeam,
    ) { }

    private safeInt(val: unknown, fallback = 0): number {
        const n = Number(val);
        return Number.isFinite(n) ? Math.trunc(n) : fallback;
    }

    async execute(input: TripPublishedPayload): Promise<void> {
        const eventId = input.eventId ?? input.messageId;
        if (!eventId) {
            throw new Error('Missing eventId/messageId in trip publication payload');
        }

        const publicationVersion = this.safeInt(input.publicationVersion, 1);
        const layoutId = input.layoutId ?? input.scheduleId ?? input.tripId;
        const layoutVersion = this.safeInt(input.layoutVersion, 1);

        // Fetch layout outside DB transaction so network latency never holds DB locks
        const layout = await this.layoutSeam.getLayout(
            layoutId,
            layoutVersion,
            input.correlationId,
        );

        try {
            await this.processWithInbox({ ...input, eventId }, layout);
        } catch (err) {
            if (err instanceof OccupiedSeatRemovalRefusedError) {
                await this.recordRefusalOutboxEvent(err, input.correlationId);
            }
            throw err;
        }
    }

    @IdempotentConsumer({
        handlerName: 'inventory.trip-published',
        getEventId: (payload: TripPublishedPayload) =>
            (payload.eventId ?? payload.messageId)!,
    })
    async processWithInbox(
        input: TripPublishedPayload,
        layout: Awaited<ReturnType<CatalogLayoutSeam['getLayout']>>,
        manager?: EntityManager,
    ): Promise<void> {
        const em = manager!;
        const publicationVersion = this.safeInt(input.publicationVersion, 1);
        const layoutVersion = this.safeInt(input.layoutVersion, 1);
        const stops = input.stops ?? [];

        // 1. Conditional upsert: Newer wins & never reopen a closed trip
        const upsertTripRes = await em.query(
            `INSERT INTO inv_trips (trip_id, publication_version, layout_version, status)
             VALUES ($1, $2, $3, 'building')
             ON CONFLICT (trip_id) DO UPDATE
             SET publication_version = EXCLUDED.publication_version,
                 layout_version = EXCLUDED.layout_version,
                 status = 'building'
             WHERE EXCLUDED.publication_version > inv_trips.publication_version
               AND inv_trips.status <> 'closed'
             RETURNING trip_id`,
            [input.tripId, publicationVersion, layoutVersion],
        );

        if (upsertTripRes.length === 0) {
            this.logger.log(
                `Ignored stale or closed trip publication for ${input.tripId} (v${publicationVersion})`,
            );
            return;
        }

        // 2. Protect occupied seats on re-publication (BR-50)
        const occupiedRows: OccupiedSeatRecord[] = await em.query(
            `SELECT DISTINCT s.id AS "seatId", s.coach_no AS "coachNumber", s.seat_no AS "seatNumber"
             FROM inv_seats s
             JOIN inv_occupations o ON o.seat_id = s.id
             WHERE s.trip_id = $1 AND o.status = 'active'`,
            [input.tripId],
        );

        const diff = LayoutDiffHelper.detectOccupiedRemovals(occupiedRows, layout.seats);
        if (diff.hasOccupiedRemovals) {
            throw new OccupiedSeatRemovalRefusedError(
                input.tripId,
                publicationVersion,
                diff.removedOccupiedSeats,
            );
        }

        // 3. Sync ordered stops cleanly
        await em.query(`DELETE FROM inv_trip_stops WHERE trip_id = $1`, [input.tripId]);
        if (stops.length > 0) {
            await em.query(
                `INSERT INTO inv_trip_stops (trip_id, idx, station_id, departs_at)
                 SELECT * FROM unnest($1::uuid[], $2::int[], $3::text[], $4::timestamptz[])`,
                [
                    stops.map(() => input.tripId),
                    stops.map((s, idx) => this.safeInt(s.idx, idx)),
                    stops.map((s) => s.stationId),
                    stops.map((s) => s.departsAt ?? null),
                ],
            );
        }

        // 4. Remove unoccupied obsolete seats and bulk-insert new layout seats
        await em.query(
            `DELETE FROM inv_seats s
             WHERE s.trip_id = $1
               AND NOT EXISTS (
                   SELECT 1 FROM inv_occupations o
                   WHERE o.seat_id = s.id AND o.status = 'active'
               )`,
            [input.tripId],
        );

        if (layout.seats.length > 0) {
            await em.query(
                `INSERT INTO inv_seats (
                    id, trip_id, coach_no, seat_no, class_code,
                    seat_layout, row_no, seat_column, adjacent_seat_no
                 )
                 SELECT * FROM unnest(
                     $1::uuid[], $2::uuid[], $3::int[], $4::varchar[],
                     $5::varchar[], $6::varchar[], $7::int[], $8::varchar[], $9::varchar[]
                 )
                 ON CONFLICT (trip_id, coach_no, seat_no) DO UPDATE
                 SET class_code = EXCLUDED.class_code,
                     seat_layout = EXCLUDED.seat_layout,
                     row_no = EXCLUDED.row_no,
                     seat_column = EXCLUDED.seat_column,
                     adjacent_seat_no = EXCLUDED.adjacent_seat_no`,
                [
                    layout.seats.map(() => uuidv4()),
                    layout.seats.map(() => input.tripId),
                    layout.seats.map((s) => this.safeInt(s.coachNumber, 1)),
                    layout.seats.map((s) => String(s.seatNumber ?? '')),
                    layout.seats.map((s) => String(s.classCode ?? 'STD')),
                    layout.seats.map((s) => String(s.seatLayout ?? '2+2')),
                    layout.seats.map((s) => this.safeInt(s.rowNumber, 1)),
                    layout.seats.map((s) => String(s.seatColumn ?? 'A')),
                    layout.seats.map((s) => s.adjacentSeatNumber || null),
                ],
            );
        }

        // 5. Mark trip on_sale and save OutboxEvent using @app/outbox entity
        const seqRes = await em.query(
            `UPDATE inv_trips
             SET status = 'on_sale', availability_seq = availability_seq + 1
             WHERE trip_id = $1
             RETURNING availability_seq`,
            [input.tripId],
        );
        const availabilitySeq = this.safeInt(seqRes[0]?.availability_seq, 1);

        const outboxRepo = em.getRepository(OutboxEvent);
        await outboxRepo.save(
            outboxRepo.create({
                event_id: uuidv4(),
                event_type: 'inventory.trip.on_sale',
                event_version: 1,
                destination_exchange: 'enr.events',
                routing_key: 'inventory.trip.on_sale',
                aggregate_type: 'trip',
                aggregate_id: input.tripId,
                aggregate_version: availabilitySeq,
                payload: {
                    tripId: input.tripId,
                    publicationVersion,
                    availabilitySeq,
                },
                headers: {
                    correlationId: input.correlationId ?? uuidv4(),
                },
                status: OutboxStatus.PENDING,
            }),
        );
    }

    private async recordRefusalOutboxEvent(
        err: OccupiedSeatRemovalRefusedError,
        correlationId?: string,
    ): Promise<void> {
        const outboxRepo = this.dataSource.getRepository(OutboxEvent);
        await outboxRepo.save(
            outboxRepo.create({
                event_id: uuidv4(),
                event_type: 'inventory.publication.refused',
                event_version: 1,
                destination_exchange: 'enr.events',
                routing_key: 'inventory.publication.refused',
                aggregate_type: 'trip',
                aggregate_id: err.tripId,
                aggregate_version: err.publicationVersion,
                payload: {
                    tripId: err.tripId,
                    publicationVersion: err.publicationVersion,
                    reason: 'OCCUPIED_SEAT_REMOVAL_REFUSED',
                    removedSeats: err.removedSeats,
                },
                headers: {
                    correlationId: correlationId ?? uuidv4(),
                },
                status: OutboxStatus.PENDING,
            }),
        );
    }
}