import { MigrationInterface, QueryRunner } from 'typeorm';

export class SagaStateMachine1732500000002 implements MigrationInterface {
    name = 'SagaStateMachine1732500000002';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TYPE booking_status_enum ADD VALUE IF NOT EXISTS 'DRAFT_INITIATED';`);
        await queryRunner.query(`ALTER TYPE booking_status_enum ADD VALUE IF NOT EXISTS 'PRICE_LOCKED';`);
        await queryRunner.query(`ALTER TYPE booking_status_enum ADD VALUE IF NOT EXISTS 'SEATS_HELD';`);
        await queryRunner.query(`ALTER TYPE booking_status_enum ADD VALUE IF NOT EXISTS 'LATE_PAYMENT_REVIEW';`);

        await queryRunner.query(`
            ALTER TABLE bookings
                ALTER COLUMN hold_id DROP NOT NULL,
                ALTER COLUMN base_fare_piasters DROP NOT NULL,
                ALTER COLUMN booking_fee_piasters DROP NOT NULL,
                ALTER COLUMN total_piasters DROP NOT NULL,
                ALTER COLUMN expires_at DROP NOT NULL,
                ADD COLUMN IF NOT EXISTS payment_id VARCHAR(100) NULL,
                ADD COLUMN IF NOT EXISTS provider_intent_id VARCHAR(120) NULL,
                ADD COLUMN IF NOT EXISTS checkout_url TEXT NULL,
                ADD COLUMN IF NOT EXISTS late_payment_detected_at TIMESTAMPTZ NULL;
        `);

        await queryRunner.query(`
            CREATE INDEX IF NOT EXISTS idx_bookings_status_expires
            ON bookings (status, expires_at);
        `);

        await queryRunner.query(`
            DO $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'saga_step_status_enum') THEN
                    CREATE TYPE saga_step_status_enum AS ENUM ('PENDING', 'COMPLETED', 'FAILED');
                END IF;
            END$$;
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS booking_saga_steps (
                id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
                booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
                step_name VARCHAR(64) NOT NULL,
                idempotency_key VARCHAR(160) NOT NULL UNIQUE,
                status saga_step_status_enum NOT NULL DEFAULT 'PENDING',
                attempts INT NOT NULL DEFAULT 0,
                payload JSONB NULL,
                last_error TEXT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                UNIQUE (booking_id, step_name)
            );
        `);

        await queryRunner.query(`
            CREATE INDEX IF NOT EXISTS idx_saga_steps_booking_status
            ON booking_saga_steps (booking_id, status);
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE IF EXISTS booking_saga_steps;`);
        await queryRunner.query(`DROP TYPE IF EXISTS saga_step_status_enum;`);
        await queryRunner.query(`DROP INDEX IF EXISTS idx_bookings_status_expires;`);
        await queryRunner.query(`
            ALTER TABLE bookings
                DROP COLUMN IF EXISTS payment_id,
                DROP COLUMN IF EXISTS provider_intent_id,
                DROP COLUMN IF EXISTS checkout_url,
                DROP COLUMN IF EXISTS late_payment_detected_at,
                ALTER COLUMN hold_id SET NOT NULL,
                ALTER COLUMN base_fare_piasters SET NOT NULL,
                ALTER COLUMN booking_fee_piasters SET NOT NULL,
                ALTER COLUMN total_piasters SET NOT NULL,
                ALTER COLUMN expires_at SET NOT NULL;
        `);
    }
}