import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreatePaymentsTable1710000000011 implements MigrationInterface {
    name = 'CreatePaymentsTable1710000000011';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            DO $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'payments_status_enum') THEN
                    CREATE TYPE payments_status_enum AS ENUM ('pending', 'captured', 'cancelled', 'failed', 'refunded');
                END IF;
            END$$;
        `);

        await queryRunner.query(`
            CREATE TABLE payments (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                booking_id UUID NOT NULL,
                booking_reference VARCHAR(64) NULL,
                traveller_id UUID NULL,
                idempotency_key VARCHAR(255) NOT NULL UNIQUE,
                provider VARCHAR(32) NOT NULL DEFAULT 'test-double',
                provider_intent_id VARCHAR(255) NULL,
                client_secret TEXT NULL,
                checkout_url TEXT NULL,
                amount_piasters INTEGER NOT NULL,
                currency VARCHAR(8) NOT NULL DEFAULT 'EGP',
                status payments_status_enum NOT NULL DEFAULT 'pending',
                failure_reason TEXT NULL,
                expires_at TIMESTAMPTZ NULL,
                captured_at TIMESTAMPTZ NULL,
                cancelled_at TIMESTAMPTZ NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
            );
        `);

        await queryRunner.query(`
            CREATE INDEX idx_payments_booking_id ON payments (booking_id);
        `);

        await queryRunner.query(`
            CREATE INDEX idx_payments_provider_intent_id ON payments (provider_intent_id);
        `);

        await queryRunner.query(`
            CREATE INDEX idx_payments_status ON payments (status);
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE IF EXISTS payments;`);
        await queryRunner.query(`DROP TYPE IF EXISTS payments_status_enum;`);
    }
}