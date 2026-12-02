import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { CandidateSeat } from '../../seats/services/seat-allocator.service';
import { InvHold } from '../entities/inv-hold.entity';

export interface TripStopMeta {
    idx: number;
    station_id: string;
    departs_at: Date | null;
}

export interface TripScheduleMeta {
    tripId: string;
    status: string;
    stops: TripStopMeta[];
}

export interface ReleasedHoldSummary {
    holdId: string;
    tripIds: string[];
}

export interface ExpiredHoldSummary {
    holdId: string;
    travellerId: string;
    tripIds: string[];
}

export interface HeldOccupationInsertRow {
    id: string;
    tripId: string;
    seatId: string;
    fromSeq: number;
    toSeq: number;
    holdId: string;
    passengerFp: Buffer;
    passengerMasked: string;
}

type TripMap = Map<string, TripScheduleMeta>;
type DateList = Array<Date | null>;
type ReleasedList = ReleasedHoldSummary[];
type ExpiredList = ExpiredHoldSummary[];
type CandidateList = CandidateSeat[];

@Injectable()
export class HoldsRepository {
    private extractReturningRows<T>(rawResult: unknown): T[] {
        if (!Array.isArray(rawResult) || rawResult.length === 0) return [];
        if (Array.isArray(rawResult[0])) {
            return rawResult[0] as T[];
        }
        return rawResult as T[];
    }

    async findHoldByIdempotencyKey(
        em: EntityManager,
        idempotencyKey: string,
    ): Promise<InvHold | null> {
        return em.findOne(InvHold, {
            where: { idempotency_key: idempotencyKey },
            relations: ['occupations', 'occupations.seat'],
        });
    }

    async findHoldForUpdate(
        em: EntityManager,
        holdId: string,
    ): Promise<InvHold | null> {
        return em
            .createQueryBuilder(InvHold, 'h')
            .setLock('pessimistic_write')
            .where('h.id = :holdId', { holdId })
            .getOne();
    }

    async findTripsWithStopsBatch(
        em: EntityManager,
        tripIds: string[],
    ): Promise<TripMap> {
        const uniqueIds = Array.from(new Set(tripIds));
        const rows = (await em.query(
            `SELECT t.trip_id, t.status, s.idx, s.station_id, s.departs_at
             FROM inv_trips t
             LEFT JOIN inv_trip_stops s ON s.trip_id = t.trip_id
             WHERE t.trip_id = ANY($1::uuid[])
             ORDER BY t.trip_id, s.idx ASC`,
            [uniqueIds],
        )) as Array<{
            trip_id: string;
            status: string;
            idx: number | null;
            station_id: string | null;
            departs_at: Date | null;
        }>;

        const map: TripMap = new Map();
        for (const r of rows) {
            let meta = map.get(r.trip_id);
            if (!meta) {
                meta = { tripId: r.trip_id, status: r.status, stops: [] };
                map.set(r.trip_id, meta);
            }
            if (r.idx !== null && r.station_id !== null) {
                meta.stops.push({
                    idx: Number(r.idx),
                    station_id: r.station_id,
                    departs_at: r.departs_at ? new Date(r.departs_at) : null,
                });
            }
        }
        return map;
    }

    async getHoldDepartureTimes(
        em: EntityManager,
        holdId: string,
    ): Promise<DateList> {
        const rows = (await em.query(
            `SELECT DISTINCT s.departs_at
             FROM inv_occupations o
             JOIN inv_trip_stops s
               ON s.trip_id = o.trip_id AND s.idx = lower(o.segment)
             WHERE o.hold_id = $1 AND o.status = 'active'`,
            [holdId],
        )) as Array<{ departs_at: Date | null }>;

        return rows.map((r) => (r.departs_at ? new Date(r.departs_at) : null));
    }

    async supersedeActiveHoldsForTraveller(
        em: EntityManager,
        travellerId: string,
    ): Promise<ReleasedList> {
        const activeHolds = (await em.query(
            `SELECT id FROM inv_holds
             WHERE traveller_id = $1 AND status = 'active'
             FOR UPDATE`,
            [travellerId],
        )) as Array<{ id: string }>;

        if (activeHolds.length === 0) return [];

        const holdIds = activeHolds.map((h) => h.id);

        await em.query(
            `UPDATE inv_holds
             SET status = 'released', release_reason = 'SUPERSEDED_BY_NEW_HOLD'
             WHERE id = ANY($1::uuid[])`,
            [holdIds],
        );

        const rawReleasedOccs = await em.query(
            `UPDATE inv_occupations
             SET status = 'released'
             WHERE hold_id = ANY($1::uuid[]) AND status = 'active'
             RETURNING hold_id, trip_id`,
            [holdIds],
        );
        const releasedOccs = this.extractReturningRows<{ hold_id: string; trip_id: string }>(rawReleasedOccs);

        return this.groupTripsByHold(holdIds, releasedOccs);
    }

    async findDuplicatePassengerOnSegment(
        em: EntityManager,
        tripId: string,
        fromSeq: number,
        toSeq: number,
        fingerprints: Buffer[],
    ): Promise<{ passenger_masked: string } | null> {
        if (fingerprints.length === 0) return null;

        const rows = (await em.query(
            `SELECT o.passenger_masked
             FROM inv_occupations o
             LEFT JOIN inv_holds h ON h.id = o.hold_id
             WHERE o.trip_id = $1
               AND o.status = 'active'
               AND o.segment && int4range($2, $3)
               AND o.passenger_fp = ANY($4::bytea[])
               AND (o.hold_id IS NULL OR h.expires_at > now())
             LIMIT 1`,
            [tripId, fromSeq, toSeq, fingerprints],
        )) as Array<{ passenger_masked: string }>;

        return rows[0] ?? null;
    }

    async findFreeSeatsForSegment(
        em: EntityManager,
        tripId: string,
        classCode: string,
        fromSeq: number,
        toSeq: number,
    ): Promise<CandidateList> {
        const rows = (await em.query(
            `SELECT s.id, s.coach_no, s.seat_no, s.class_code,
                    s.seat_layout, s.row_no, s.seat_column, s.adjacent_seat_no
             FROM inv_seats s
             WHERE s.trip_id = $1
               AND s.class_code = $2
               AND NOT EXISTS (
                   SELECT 1
                   FROM inv_occupations o
                   LEFT JOIN inv_holds h ON h.id = o.hold_id
                   WHERE o.seat_id = s.id
                     AND o.status = 'active'
                     AND o.segment && int4range($3, $4)
                     AND (o.hold_id IS NULL OR h.expires_at > now())
               )
             ORDER BY s.coach_no ASC, s.row_no ASC, s.seat_column ASC, s.seat_no ASC`,
            [tripId, classCode, fromSeq, toSeq],
        )) as Array<{
            id: string;
            coach_no: number;
            seat_no: string;
            class_code: string;
            seat_layout: string;
            row_no: number;
            seat_column: string;
            adjacent_seat_no: string | null;
        }>;

        return rows.map((r) => ({
            id: r.id,
            coachNo: Number(r.coach_no),
            seatNo: r.seat_no,
            classCode: r.class_code,
            seatLayout: r.seat_layout,
            rowNo: Number(r.row_no),
            seatColumn: r.seat_column,
            adjacentSeatNo: r.adjacent_seat_no,
        }));
    }

    async bulkInsertHeldOccupations(
        em: EntityManager,
        rows: HeldOccupationInsertRow[],
    ): Promise<void> {
        if (rows.length === 0) return;

        await em.query(
            `INSERT INTO inv_occupations (
                id, trip_id, seat_id, segment, kind, status, hold_id, passenger_fp, passenger_masked
             )
             SELECT
                u.id, u.trip_id, u.seat_id, int4range(u.lo, u.hi),
                'hold', 'active', u.hold_id, u.passenger_fp, u.passenger_masked
             FROM unnest(
                $1::uuid[], $2::uuid[], $3::uuid[], $4::int[],
                $5::int[], $6::uuid[], $7::bytea[], $8::text[]
             ) AS u(id, trip_id, seat_id, lo, hi, hold_id, passenger_fp, passenger_masked)`,
            [
                rows.map((r) => r.id),
                rows.map((r) => r.tripId),
                rows.map((r) => r.seatId),
                rows.map((r) => r.fromSeq),
                rows.map((r) => r.toSeq),
                rows.map((r) => r.holdId),
                rows.map((r) => r.passengerFp),
                rows.map((r) => r.passengerMasked),
            ],
        );
    }

    async releaseSingleHold(
        em: EntityManager,
        holdId: string,
        reason: string,
    ): Promise<string[]> {
        await em.query(
            `UPDATE inv_holds
             SET status = 'released', release_reason = $2
             WHERE id = $1`,
            [holdId, reason],
        );

        const rawRows = await em.query(
            `UPDATE inv_occupations
             SET status = 'released'
             WHERE hold_id = $1 AND status = 'active'
             RETURNING trip_id`,
            [holdId],
        );
        const rows = this.extractReturningRows<{ trip_id: string }>(rawRows);

        return Array.from(new Set(rows.map((r) => r.trip_id)));
    }

    async claimExpiredHoldsBatch(
        em: EntityManager,
        batchSize = 500,
    ): Promise<ExpiredList> {
        const rawClaimed = await em.query(
            `UPDATE inv_holds
             SET status = 'expired', release_reason = 'TTL_EXPIRED'
             WHERE id IN (
                 SELECT id
                 FROM inv_holds
                 WHERE status = 'active' AND expires_at <= now()
                 ORDER BY expires_at ASC
                 LIMIT $1
                 FOR UPDATE SKIP LOCKED
             )
             RETURNING id, traveller_id`,
            [batchSize],
        );
        const claimed = this.extractReturningRows<{ id: string; traveller_id: string }>(rawClaimed);

        if (claimed.length === 0) return [];

        const holdIds = claimed.map((h) => h.id);
        const rawExpiredOccs = await em.query(
            `UPDATE inv_occupations
             SET status = 'expired'
             WHERE hold_id = ANY($1::uuid[]) AND status = 'active'
             RETURNING hold_id, trip_id`,
            [holdIds],
        );
        const expiredOccs = this.extractReturningRows<{ hold_id: string; trip_id: string }>(rawExpiredOccs);

        const grouped = this.groupTripsByHold(holdIds, expiredOccs);
        const travellerByHold = new Map(claimed.map((c) => [c.id, c.traveller_id]));

        return grouped.map((g) => ({
            holdId: g.holdId,
            travellerId: travellerByHold.get(g.holdId)!,
            tripIds: g.tripIds,
        }));
    }

    private groupTripsByHold(
        holdIds: string[],
        rows: Array<{ hold_id: string; trip_id: string }>,
    ): ReleasedList {
        const tripsByHold = new Map<string, Set<string>>();
        for (const row of rows) {
            const set = tripsByHold.get(row.hold_id) ?? new Set<string>();
            set.add(row.trip_id);
            tripsByHold.set(row.hold_id, set);
        }

        return holdIds.map((holdId) => ({
            holdId,
            tripIds: Array.from(tripsByHold.get(holdId) ?? []),
        }));
    }

    async confirmSingleHold(
        em: EntityManager,
        holdId: string,
    ): Promise<string[]> {
        await em.query(
            `UPDATE inv_holds
             SET status = 'confirmed', release_reason = NULL
             WHERE id = $1`,
            [holdId],
        );

        const rawRows = await em.query(
            `UPDATE inv_occupations
             SET kind = 'sold'
             WHERE hold_id = $1 AND status = 'active'
             RETURNING trip_id`,
            [holdId],
        );
        const rows = this.extractReturningRows<{ trip_id: string }>(rawRows);

        return Array.from(new Set(rows.map((r) => r.trip_id)));
    }
}