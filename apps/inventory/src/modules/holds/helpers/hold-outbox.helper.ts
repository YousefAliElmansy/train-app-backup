import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class HoldOutboxHelper {
    async bumpTripVersions(
        em: EntityManager,
        tripIds: string[],
    ): Promise<Record<string, number>> {
        const uniqueIds = Array.from(new Set(tripIds)).sort();
        if (uniqueIds.length === 0) return {};

        const raw = await em.query(
            `UPDATE inv_trips
             SET availability_seq = availability_seq + 1
             WHERE trip_id = ANY($1::uuid[])
             RETURNING trip_id, availability_seq`,
            [uniqueIds],
        );

        const rows: Array<{ trip_id: string; availability_seq: string | number }> =
            Array.isArray(raw) && Array.isArray(raw[0]) ? raw[0] : (raw ?? []);

        const versions: Record<string, number> = {};
        for (const row of rows) {
            versions[row.trip_id] = Number(row.availability_seq);
        }
        return versions;
    }

    async emitHoldCreated(
        em: EntityManager,
        params: {
            holdId: string;
            travellerId: string;
            tripIds: string[];
            expiresAt: Date;
            correlationId?: string;
        },
    ): Promise<void> {
        const uniqueTripIds = Array.from(new Set(params.tripIds));
        const tripVersions = await this.bumpTripVersions(em, uniqueTripIds);

        const eventId = uuidv4();
        const cid = params.correlationId ?? uuidv4();
        const payload = JSON.stringify({
            holdId: params.holdId,
            travellerId: params.travellerId,
            tripIds: uniqueTripIds,
            tripVersions,
            expiresAt: params.expiresAt.toISOString(),
        });
        const headers = JSON.stringify({ correlationId: cid });

        await em.query(
            `INSERT INTO outbox_events (
                event_id, event_type, event_version, destination_exchange,
                routing_key, aggregate_type, aggregate_id, aggregate_version,
                payload, headers, status
             ) VALUES (
                $1::uuid, 'inventory.hold.created', 1, 'enr.events',
                'inventory.hold.created', 'hold', $2::uuid, 1,
                $3::jsonb, $4::jsonb, 'pending'
             )`,
            [eventId, params.holdId, payload, headers],
        );
    }

    async emitHoldsReleasedBatch(
        em: EntityManager,
        items: Array<{
            holdId: string;
            travellerId: string;
            tripIds: string[];
            reason: string;
        }>,
        correlationId?: string,
    ): Promise<void> {
        if (items.length === 0) return;

        const allTripIds = items.flatMap((i) => i.tripIds);
        const latestVersions = await this.bumpTripVersions(em, allTripIds);

        const cid = correlationId ?? uuidv4();
        const headers = JSON.stringify({ correlationId: cid });

        const eventIds = items.map(() => uuidv4());
        const aggregateIds = items.map((i) => i.holdId);
        const payloads = items.map((i) => {
            const uniqueTrips = Array.from(new Set(i.tripIds));
            const tripVersions: Record<string, number> = {};
            for (const tid of uniqueTrips) {
                if (latestVersions[tid] !== undefined) {
                    tripVersions[tid] = latestVersions[tid];
                }
            }
            return JSON.stringify({
                holdId: i.holdId,
                travellerId: i.travellerId,
                tripIds: uniqueTrips,
                tripVersions,
                reason: i.reason,
            });
        });
        const headersArr = items.map(() => headers);

        await em.query(
            `INSERT INTO outbox_events (
                event_id, event_type, event_version, destination_exchange,
                routing_key, aggregate_type, aggregate_id, aggregate_version,
                payload, headers, status
             )
             SELECT
                u.event_id, 'inventory.hold.released', 1, 'enr.events',
                'inventory.hold.released', 'hold', u.aggregate_id, 2,
                u.payload::jsonb, u.headers::jsonb, 'pending'
             FROM unnest(
                $1::uuid[], $2::uuid[], $3::text[], $4::text[]
             ) AS u(event_id, aggregate_id, payload, headers)`,
            [eventIds, aggregateIds, payloads, headersArr],
        );
    }

    async emitHoldConfirmed(
        em: EntityManager,
        params: {
            holdId: string;
            travellerId: string;
            bookingId?: string;
            tripIds: string[];
            correlationId?: string;
        },
    ): Promise<void> {
        const uniqueTripIds = Array.from(new Set(params.tripIds));
        const tripVersions = await this.bumpTripVersions(em, uniqueTripIds);

        const eventId = uuidv4();
        const cid = params.correlationId ?? uuidv4();
        const payload = JSON.stringify({
            holdId: params.holdId,
            travellerId: params.travellerId,
            bookingId: params.bookingId ?? null,
            tripIds: uniqueTripIds,
            tripVersions,
        });
        const headers = JSON.stringify({ correlationId: cid });

        await em.query(
            `INSERT INTO outbox_events (
                event_id, event_type, event_version, destination_exchange,
                routing_key, aggregate_type, aggregate_id, aggregate_version,
                payload, headers, status
             ) VALUES (
                $1::uuid, 'inventory.hold.confirmed', 1, 'enr.events',
                'inventory.hold.confirmed', 'hold', $2::uuid, 2,
                $3::jsonb, $4::jsonb, 'pending'
             )`,
            [eventId, params.holdId, payload, headers],
        );
    }
}