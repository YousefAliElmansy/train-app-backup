import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitInventorySchema1710000000001 implements MigrationInterface {
    name = 'InitInventorySchema1710000000001';

    public async up(queryRunner: QueryRunner): Promise<void> {
        // 1. Required PostgreSQL extension for combining UUID (=) with int4range (&&) in GiST exclusion constraints
        await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS btree_gist;`);

        // 2. Trips replicated from Catalog
        await queryRunner.query(`
            CREATE TABLE inv_trips (
                trip_id UUID PRIMARY KEY,
                publication_version INT NOT NULL,
                layout_version INT NOT NULL,
                status VARCHAR(16) NOT NULL CHECK (status IN ('building', 'on_sale', 'closed')),
                availability_seq BIGINT NOT NULL DEFAULT 0,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );
        `);

        // 3. Ordered stops per trip (0..N-1)
        await queryRunner.query(`
            CREATE TABLE inv_trip_stops (
                trip_id UUID NOT NULL REFERENCES inv_trips(trip_id) ON DELETE CASCADE,
                idx INT NOT NULL,
                station_id TEXT NOT NULL,
                departs_at TIMESTAMPTZ NULL,
                PRIMARY KEY (trip_id, idx),
                UNIQUE (trip_id, station_id)
            );
        `);

        // 4. Physical seats instantiated per trip
        await queryRunner.query(`
            CREATE TABLE inv_seats (
                id UUID PRIMARY KEY,
                trip_id UUID NOT NULL REFERENCES inv_trips(trip_id) ON DELETE CASCADE,
                coach_no INT NOT NULL,
                seat_no VARCHAR(8) NOT NULL,
                class_code VARCHAR(16) NOT NULL,
                seat_layout VARCHAR(8) NOT NULL,
                row_no INT NOT NULL,
                seat_column VARCHAR(4) NOT NULL,
                adjacent_seat_no VARCHAR(8) NULL,
                UNIQUE (trip_id, coach_no, seat_no)
            );
        `);
        await queryRunner.query(`
            CREATE INDEX idx_inv_seats_trip_class ON inv_seats (trip_id, class_code, coach_no, row_no, seat_column);
        `);

        // 5. Temporary seat holds (SEAT-3)
        await queryRunner.query(`
            CREATE TABLE inv_holds (
                id UUID PRIMARY KEY,
                traveller_id UUID NOT NULL,
                idempotency_key VARCHAR(128) NOT NULL UNIQUE,
                status VARCHAR(16) NOT NULL CHECK (status IN ('active', 'confirmed', 'released', 'expired')),
                expires_at TIMESTAMPTZ NOT NULL,
                extended_once BOOLEAN NOT NULL DEFAULT FALSE,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );
        `);
        await queryRunner.query(`
            CREATE INDEX idx_inv_holds_active_expiry ON inv_holds (expires_at) WHERE status = 'active';
        `);
        // BR-28: At most one active hold per traveller at any moment
        await queryRunner.query(`
            CREATE UNIQUE INDEX idx_inv_holds_one_active_per_traveller ON inv_holds (traveller_id) WHERE status = 'active';
        `);

        // 6. Seat & passenger segment occupations (SEAT-1 & SEAT-3)
        await queryRunner.query(`
            CREATE TABLE inv_occupations (
                id UUID PRIMARY KEY,
                trip_id UUID NOT NULL REFERENCES inv_trips(trip_id) ON DELETE CASCADE,
                seat_id UUID NOT NULL REFERENCES inv_seats(id) ON DELETE RESTRICT,
                segment INT4RANGE NOT NULL CHECK (NOT isempty(segment) AND lower_inc(segment) AND NOT upper_inc(segment)),
                kind VARCHAR(8) NOT NULL CHECK (kind IN ('hold', 'sold')),
                status VARCHAR(16) NOT NULL CHECK (status IN ('active', 'released', 'expired')),
                hold_id UUID NULL REFERENCES inv_holds(id) ON DELETE SET NULL,
                booking_id UUID NULL,
                passenger_fp BYTEA NOT NULL,
                passenger_masked VARCHAR(32) NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                CONSTRAINT chk_occupation_hold_link CHECK (
                    (kind = 'hold' AND hold_id IS NOT NULL) OR
                    (kind = 'sold')
                ),
                -- Prevent double-booking the same physical seat on overlapping segments
                CONSTRAINT seat_no_overlap EXCLUDE USING gist (
                    seat_id WITH =,
                    segment WITH &&
                ) WHERE (status = 'active'),
                -- BR-27: Prevent the same national ID fingerprint from holding/buying two seats on overlapping segments of the same trip
                CONSTRAINT passenger_no_overlap EXCLUDE USING gist (
                    trip_id WITH =,
                    passenger_fp WITH =,
                    segment WITH &&
                ) WHERE (status = 'active')
            );
        `);
        await queryRunner.query(`
            CREATE INDEX idx_inv_occupations_trip_active ON inv_occupations (trip_id) WHERE status = 'active';
        `);
        await queryRunner.query(`
            CREATE INDEX idx_inv_occupations_hold_id ON inv_occupations (hold_id) WHERE hold_id IS NOT NULL;
        `);

        // 7. Inbox table matching @app/inbox (ProcessedEvent entity)
        await queryRunner.query(`
            CREATE TABLE processed_events (
                event_id UUID NOT NULL,
                handler_name VARCHAR(100) NOT NULL,
                processed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                PRIMARY KEY (event_id, handler_name)
            );
        `);
        await queryRunner.query(`
            CREATE INDEX idx_processed_events_processed_at ON processed_events (processed_at);
        `);

        // 8. Transactional Outbox table matching @app/outbox (OutboxEvent entity)
        await queryRunner.query(`
            DO $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'outbox_events_status_enum') THEN
                    CREATE TYPE outbox_events_status_enum AS ENUM ('pending', 'published', 'dead');
                END IF;
            END$$;
        `);
        await queryRunner.query(`
            CREATE TABLE outbox_events (
                seq BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                event_id UUID NOT NULL UNIQUE,
                event_type TEXT NOT NULL,
                event_version INT NOT NULL DEFAULT 1,
                destination_exchange TEXT NULL,
                routing_key TEXT NOT NULL,
                aggregate_type TEXT NOT NULL,
                aggregate_id UUID NOT NULL,
                aggregate_version INT NULL,
                payload JSONB NOT NULL,
                headers JSONB NOT NULL,
                occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                status outbox_events_status_enum NOT NULL DEFAULT 'pending'
            );
        `);
        await queryRunner.query(`
            CREATE INDEX outbox_published_cleanup_idx ON outbox_events (occurred_at);
        `);
        await queryRunner.query(`
            CREATE INDEX idx_outbox_events_pending ON outbox_events (seq) WHERE status = 'pending';
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE IF EXISTS outbox_events;`);
        await queryRunner.query(`DROP TYPE IF EXISTS outbox_events_status_enum;`);
        await queryRunner.query(`DROP TABLE IF EXISTS processed_events;`);
        await queryRunner.query(`DROP TABLE IF EXISTS inv_occupations;`);
        await queryRunner.query(`DROP TABLE IF EXISTS inv_holds;`);
        await queryRunner.query(`DROP TABLE IF EXISTS inv_seats;`);
        await queryRunner.query(`DROP TABLE IF EXISTS inv_trip_stops;`);
        await queryRunner.query(`DROP TABLE IF EXISTS inv_trips;`);
    }
}