import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { SegmentValidator, TripStopRow } from '../validators/segment.validator';

export interface AvailabilitySegmentRequest {
    tripId: string;
    originStationId: string;
    destinationStationId: string;
}

export interface ClassAvailabilityCount {
    tripId: string;
    classCode: string;
    freeSeats: number;
}

@Injectable()
export class GetAvailabilityUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly segmentValidator: SegmentValidator,
    ) { }

    async execute(requests: AvailabilitySegmentRequest[]): Promise<ClassAvailabilityCount[]> {
        if (requests.length === 0) {
            return [];
        }

        const uniqueTripIds = Array.from(new Set(requests.map((r) => r.tripId)));

        // Query 1: Fetch trip status + ordered stops for all requested trips in a single batch
        const tripAndStopRows: Array<
            TripStopRow & { trip_id: string; trip_status: string }
        > = await this.dataSource.query(
            `SELECT t.trip_id, t.status AS trip_status, s.idx, s.station_id, s.departs_at
             FROM inv_trips t
             LEFT JOIN inv_trip_stops s ON s.trip_id = t.trip_id
             WHERE t.trip_id = ANY($1::uuid[])
             ORDER BY t.trip_id, s.idx ASC`,
            [uniqueTripIds],
        );

        const tripStatusMap = new Map<string, string>();
        const stopsByTrip = new Map<string, TripStopRow[]>();

        for (const row of tripAndStopRows) {
            tripStatusMap.set(row.trip_id, row.trip_status);
            if (row.idx !== null && row.station_id !== null) {
                const list = stopsByTrip.get(row.trip_id) ?? [];
                list.push({
                    idx: row.idx,
                    station_id: row.station_id,
                    departs_at: row.departs_at,
                });
                stopsByTrip.set(row.trip_id, list);
            }
        }

        const tripIds: string[] = [];
        const loSeqs: number[] = [];
        const hiSeqs: number[] = [];

        for (const req of requests) {
            const status = tripStatusMap.get(req.tripId);

            // Skip trips not yet synced to inventory or not on sale without failing the batch
            if (!status || status !== 'on_sale') {
                continue;
            }

            const tripStops = stopsByTrip.get(req.tripId) ?? [];
            if (tripStops.length === 0) {
                continue;
            }

            const bounds = this.segmentValidator.resolveAndValidate(
                req.tripId,
                tripStops,
                req.originStationId,
                req.destinationStationId,
            );

            tripIds.push(req.tripId);
            loSeqs.push(bounds.fromSeq);
            hiSeqs.push(bounds.toSeq);
        }

        if (tripIds.length === 0) {
            return [];
        }

        // Query 2: Single unnest query across all valid on_sale trips & segments (Zero N+1)
        const rows: Array<{ trip_id: string; class_code: string; free: string }> =
            await this.dataSource.query(
                `WITH req(trip_id, lo, hi) AS (
                    SELECT * FROM unnest($1::uuid[], $2::int[], $3::int[])
                )
                SELECT r.trip_id, s.class_code, COUNT(*)::int AS free
                FROM req r
                JOIN inv_trips t ON t.trip_id = r.trip_id AND t.status = 'on_sale'
                JOIN inv_seats s ON s.trip_id = r.trip_id
                WHERE NOT EXISTS (
                    SELECT 1
                    FROM inv_occupations o
                    LEFT JOIN inv_holds h ON h.id = o.hold_id
                    WHERE o.seat_id = s.id
                      AND o.status = 'active'
                      AND o.segment && int4range(r.lo, r.hi)
                      AND (o.hold_id IS NULL OR h.expires_at > now())
                )
                GROUP BY r.trip_id, s.class_code`,
                [tripIds, loSeqs, hiSeqs],
            );

        return rows.map((r) => ({
            tripId: r.trip_id,
            classCode: r.class_code,
            freeSeats: Number(r.free),
        }));
    }
}