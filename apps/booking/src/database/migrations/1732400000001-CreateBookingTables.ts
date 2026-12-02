import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateBookingTables1732400000001 implements MigrationInterface {
    name = 'CreateBookingTables1732400000001';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp";`);

        await queryRunner.query(`
            DO $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'booking_status_enum') THEN
                    CREATE TYPE booking_status_enum AS ENUM (
                        'DRAFT',
                        'TERMS_ACCEPTED',
                        'AWAITING_PAYMENT',
                        'CONFIRMED',
                        'ABANDONED',
                        'EXPIRED',
                        'CANCELLED'
                    );
                END IF;
            END$$;
        `);

        await queryRunner.query(`
            DO $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'outbox_events_status_enum') THEN
                    CREATE TYPE outbox_events_status_enum AS ENUM ('pending', 'published', 'dead');
                END IF;
            END$$;
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS bookings (
                id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
                booking_reference VARCHAR(20) NOT NULL UNIQUE,
                traveller_id UUID NOT NULL,
                idempotency_key VARCHAR(128) NOT NULL UNIQUE,
                hold_id UUID NOT NULL,
                status booking_status_enum NOT NULL DEFAULT 'DRAFT',
                currency VARCHAR(3) NOT NULL DEFAULT 'EGP',
                base_fare_piasters INT NOT NULL,
                booking_fee_piasters INT NOT NULL,
                total_piasters INT NOT NULL,
                expires_at TIMESTAMPTZ NOT NULL,
                terms_accepted_at TIMESTAMPTZ NULL,
                terms_version VARCHAR(32) NULL,
                terms_ip_address VARCHAR(64) NULL,
                terms_user_agent TEXT NULL,
                abandoned_at TIMESTAMPTZ NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );
        `);

        await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_bookings_traveller ON bookings (traveller_id, created_at DESC);`);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_bookings_hold ON bookings (hold_id);`);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS booking_passengers (
                id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
                booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
                passenger_index INT NOT NULL,
                saved_passenger_id UUID NOT NULL,
                first_name VARCHAR(100) NOT NULL,
                last_name VARCHAR(100) NOT NULL,
                national_id_encrypted TEXT NOT NULL,
                national_id_fp BYTEA NOT NULL,
                masked_national_id VARCHAR(32) NOT NULL,
                is_self BOOLEAN NOT NULL DEFAULT false,
                UNIQUE (booking_id, passenger_index),
                UNIQUE (booking_id, saved_passenger_id)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS booking_legs (
                id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
                booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
                leg_index INT NOT NULL,
                trip_id UUID NOT NULL,
                train_number VARCHAR(32) NOT NULL,
                train_type VARCHAR(64) NOT NULL,
                origin_station_id UUID NOT NULL,
                origin_station_name VARCHAR(150) NOT NULL,
                destination_station_id UUID NOT NULL,
                destination_station_name VARCHAR(150) NOT NULL,
                departure_date VARCHAR(16) NOT NULL,
                departure_time VARCHAR(16) NOT NULL,
                arrival_time VARCHAR(16) NOT NULL,
                class_code VARCHAR(32) NOT NULL,
                class_name VARCHAR(100) NOT NULL,
                unit_price_piasters INT NOT NULL,
                seating_tier VARCHAR(32) NOT NULL,
                split_notice JSONB NULL,
                UNIQUE (booking_id, leg_index)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS booking_seat_assignments (
                id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
                leg_id UUID NOT NULL REFERENCES booking_legs(id) ON DELETE CASCADE,
                passenger_index INT NOT NULL,
                seat_id UUID NOT NULL,
                coach_no INT NOT NULL,
                seat_no VARCHAR(16) NOT NULL,
                class_code VARCHAR(32) NOT NULL,
                unit_price_piasters INT NOT NULL,
                UNIQUE (leg_id, passenger_index)
            );
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS outbox_events (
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
            CREATE TABLE IF NOT EXISTS processed_events (
                event_id UUID PRIMARY KEY,
                consumer_name VARCHAR(100) NOT NULL,
                processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE IF EXISTS processed_events;`);
        await queryRunner.query(`DROP TABLE IF EXISTS outbox_events;`);
        await queryRunner.query(`DROP TABLE IF EXISTS booking_seat_assignments;`);
        await queryRunner.query(`DROP TABLE IF EXISTS booking_legs;`);
        await queryRunner.query(`DROP TABLE IF EXISTS booking_passengers;`);
        await queryRunner.query(`DROP TABLE IF EXISTS bookings;`);
        await queryRunner.query(`DROP TYPE IF EXISTS outbox_events_status_enum;`);
        await queryRunner.query(`DROP TYPE IF EXISTS booking_status_enum;`);
    }
}