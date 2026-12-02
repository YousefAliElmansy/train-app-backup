import * as dotenv from 'dotenv';
import * as path from 'path';
import { Client } from 'pg';
import { DataSource } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

import { InitInventorySchema1710000000001 } from '../src/database/migrations/1710000000001-InitInventorySchema';
import { InvTrip } from '../src/modules/seats/entities/inv-trip.entity';
import { InvTripStop } from '../src/modules/seats/entities/inv-trip-stop.entity';
import { InvSeat } from '../src/modules/seats/entities/inv-seat.entity';
import { InvHold } from '../src/modules/holds/entities/inv-hold.entity';
import { InvOccupation } from '../src/modules/holds/entities/inv-occupation.entity';
import { SyncTripPublicationUseCase } from '../src/modules/seats/use-cases/sync-trip-publication.use-case';
import { GetAvailabilityUseCase } from '../src/modules/seats/use-cases/get-availability.use-case';
import { SegmentValidator } from '../src/modules/seats/validators/segment.validator';
import { OutboxEvent } from 'libs/outbox/src';
import { InboxService, ProcessedEvent } from 'libs/inbox/src';

function logAggregateDetails(err: any, depth = 0): void {
    if (!err) return;
    const indent = '  '.repeat(depth);
    console.error(`${indent}[Error depth=${depth}]:`, err?.message ?? err);
    if (err?.stack) {
        console.error(`${indent}Stack:`, err.stack);
    }
    if (err?.cause) {
        console.error(`${indent}Cause:`);
        logAggregateDetails(err.cause, depth + 1);
    }
    if (Array.isArray(err?.errors)) {
        err.errors.forEach((innerErr: any, idx: number) => {
            console.error(`${indent}Sub-error [${idx}]:`);
            logAggregateDetails(innerErr, depth + 1);
        });
    }
}

describe('SEAT-1 Integration Tests (Real Postgres)', () => {
    let dataSource: DataSource;
    let syncUseCase: SyncTripPublicationUseCase;
    let availabilityUseCase: GetAvailabilityUseCase;

    const mockLayoutSeam: any = {
        getLayout: jest.fn(async (layoutId: string, layoutVersion: number) => ({
            layoutId,
            layoutVersion,
            seats: [
                {
                    coachNumber: 1,
                    seatNumber: '12',
                    classCode: 'FIRST',
                    seatLayout: '2+1',
                    rowNumber: 1,
                    seatColumn: 'A',
                    adjacentSeatNumber: '14',
                },
                {
                    coachNumber: 1,
                    seatNumber: '14',
                    classCode: 'FIRST',
                    seatLayout: '2+1',
                    rowNumber: 1,
                    seatColumn: 'B',
                    adjacentSeatNumber: '12',
                },
            ],
        })),
    };

    beforeAll(async () => {
        const host = process.env.TEST_DB_HOST ?? process.env.DB_HOST ?? 'localhost';
        const port = Number(process.env.TEST_DB_PORT ?? process.env.DB_PORT ?? 5432);
        const username =
            process.env.TEST_DB_USER ?? process.env.POSTGRES_USER ?? 'postgres';
        const password =
            process.env.TEST_DB_PASS ?? process.env.POSTGRES_PASSWORD ?? 'postgres';
        const dbName = process.env.TEST_DB_NAME ?? 'inventory_test';

        try {
            // Ensure isolated test database exists before TypeORM connects
            const adminClient = new Client({
                host,
                port,
                user: username,
                password,
                database: 'postgres',
            });
            await adminClient.connect();
            const existsRes = await adminClient.query(
                `SELECT 1 FROM pg_database WHERE datname = $1`,
                [dbName],
            );
            if (existsRes.rowCount === 0) {
                await adminClient.query(`CREATE DATABASE "${dbName}"`);
            }
            await adminClient.end();

            dataSource = new DataSource({
                type: 'postgres',
                host,
                port,
                username,
                password,
                database: dbName,
                entities: [
                    InvTrip,
                    InvTripStop,
                    InvSeat,
                    InvHold,
                    InvOccupation,
                    OutboxEvent,
                    ProcessedEvent,
                ],
                migrations: [InitInventorySchema1710000000001],
                synchronize: false,
            });

            await dataSource.initialize();
            await dataSource.runMigrations();

            const inboxService = new InboxService();
            syncUseCase = new SyncTripPublicationUseCase(
                dataSource,
                inboxService,
                mockLayoutSeam,
            );
            availabilityUseCase = new GetAvailabilityUseCase(
                dataSource,
                new SegmentValidator(),
            );
        } catch (err: any) {
            console.error('BEFORE_ALL_ERROR:', {
                host,
                port,
                username,
                dbName,
            });
            logAggregateDetails(err);
            throw err;
        }
    });

    afterAll(async () => {
        if (dataSource?.isInitialized) {
            await dataSource.destroy();
        }
    });

    it('enforces EXCLUDE USING gist (23P01 on overlapping segments, allows touching segments)', async () => {
        const tripId = uuidv4();
        await syncUseCase.execute({
            eventId: uuidv4(),
            tripId,
            publicationVersion: 1,
            layoutId: uuidv4(),
            layoutVersion: 1,
            stops: [
                { idx: 0, stationId: 'CAI', departsAt: '2026-12-01T08:00:00Z' },
                { idx: 1, stationId: 'BNH', departsAt: '2026-12-01T08:40:00Z' },
                { idx: 2, stationId: 'TNT', departsAt: '2026-12-01T09:15:00Z' },
                { idx: 3, stationId: 'ALX', departsAt: null },
            ],
        });

        const [seat] = await dataSource.query(
            `SELECT id FROM inv_seats WHERE trip_id = $1 AND seat_no = '12'`,
            [tripId],
        );

        // 1. Insert Cairo -> Tanta [0, 2)
        await dataSource.query(
            `INSERT INTO inv_occupations (id, trip_id, seat_id, segment, kind, status, hold_id, passenger_fp, passenger_masked)
             VALUES ($1, $2, $3, '[0,2)'::int4range, 'sold', 'active', NULL, '\\x0102'::bytea, '299********01')`,
            [uuidv4(), tripId, seat.id],
        );

        // 2. Touching Tanta -> Alex [2, 3) MUST SUCCEED
        await expect(
            dataSource.query(
                `INSERT INTO inv_occupations (id, trip_id, seat_id, segment, kind, status, hold_id, passenger_fp, passenger_masked)
                 VALUES ($1, $2, $3, '[2,3)'::int4range, 'sold', 'active', NULL, '\\x0304'::bytea, '299********02')`,
                [uuidv4(), tripId, seat.id],
            ),
        ).resolves.toBeDefined();

        // 3. Overlapping Banha -> Tanta [1, 2) MUST FAIL WITH 23P01
        await expect(
            dataSource.query(
                `INSERT INTO inv_occupations (id, trip_id, seat_id, segment, kind, status, hold_id, passenger_fp, passenger_masked)
                 VALUES ($1, $2, $3, '[1,2)'::int4range, 'sold', 'active', NULL, '\\x0506'::bytea, '299********03')`,
                [uuidv4(), tripId, seat.id],
            ),
        ).rejects.toMatchObject({ code: '23P01' });
    });

    it('is idempotent when the same publication message arrives twice', async () => {
        const tripId = uuidv4();
        const eventId = uuidv4();
        const payload = {
            eventId,
            tripId,
            publicationVersion: 1,
            layoutId: uuidv4(),
            layoutVersion: 1,
            stops: [
                { idx: 0, stationId: 'CAI', departsAt: '2026-12-02T08:00:00Z' },
                { idx: 1, stationId: 'ALX', departsAt: null },
            ],
        };

        await syncUseCase.execute(payload);
        await syncUseCase.execute(payload);

        const seats = await dataSource.query(
            `SELECT * FROM inv_seats WHERE trip_id = $1`,
            [tripId],
        );
        expect(seats).toHaveLength(2);
    });

    it('uses constant DB round-trips for 20 trips vs 1 trip (Zero N+1)', async () => {
        const tripIds: string[] = [];
        for (let i = 0; i < 20; i++) {
            const id = uuidv4();
            tripIds.push(id);
            await syncUseCase.execute({
                eventId: uuidv4(),
                tripId: id,
                publicationVersion: 1,
                layoutId: uuidv4(),
                layoutVersion: 1,
                stops: [
                    { idx: 0, stationId: 'CAI', departsAt: '2026-12-03T08:00:00Z' },
                    { idx: 1, stationId: 'ALX', departsAt: null },
                ],
            });
        }

        const spy = jest.spyOn(dataSource, 'query');
        spy.mockClear();
        await availabilityUseCase.execute([
            { tripId: tripIds[0], originStationId: 'CAI', destinationStationId: 'ALX' },
        ]);
        const oneTripQueries = spy.mock.calls.length;

        spy.mockClear();
        await availabilityUseCase.execute(
            tripIds.map((tripId) => ({
                tripId,
                originStationId: 'CAI',
                destinationStationId: 'ALX',
            })),
        );
        const twentyTripsQueries = spy.mock.calls.length;

        expect(twentyTripsQueries).toBe(oneTripQueries);
        expect(twentyTripsQueries).toBe(2);
    });
});