import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitPaymentSchema1710000000010 implements MigrationInterface {
    name = 'InitPaymentSchema1710000000010';

    public async up(queryRunner: QueryRunner): Promise<void> {
        // 1. Stripe Webhook Events (deduplication + out-of-order protection)
        await queryRunner.query(`
            DO $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'stripe_webhook_events_status_enum') THEN
                    CREATE TYPE stripe_webhook_events_status_enum AS ENUM ('received', 'processed', 'ignored', 'failed');
                END IF;
            END$$;
        `);

        await queryRunner.query(`
            CREATE TABLE stripe_webhook_events (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                stripe_event_id VARCHAR(255) NOT NULL UNIQUE,
                event_type VARCHAR(120) NOT NULL,
                object_id VARCHAR(255) NULL,
                stripe_created_at BIGINT NULL,
                livemode BOOLEAN NOT NULL DEFAULT FALSE,
                status stripe_webhook_events_status_enum NOT NULL DEFAULT 'received',
                ignore_reason VARCHAR(120) NULL,
                received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                processed_at TIMESTAMPTZ NULL
            );
        `);

        await queryRunner.query(`
            CREATE INDEX idx_stripe_webhook_object_type_created
            ON stripe_webhook_events (object_id, event_type, stripe_created_at);
        `);

        // 2. Inbox table matching ProcessedEvent (libs/inbox/src)
        await queryRunner.query(`
            CREATE TABLE processed_events (
                event_id UUID NOT NULL,
                handler_name VARCHAR(100) NOT NULL,
                processed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                PRIMARY KEY (event_id, handler_name)
            );
        `);

        await queryRunner.query(`
            CREATE INDEX idx_processed_events_processed_at
            ON processed_events (processed_at);
        `);

        // 3. Transactional Outbox table matching OutboxEvent (libs/outbox/src)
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
            CREATE INDEX outbox_published_cleanup_idx
            ON outbox_events (occurred_at);
        `);

        await queryRunner.query(`
            CREATE INDEX idx_outbox_events_pending
            ON outbox_events (seq) WHERE status = 'pending';
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE IF EXISTS outbox_events;`);
        await queryRunner.query(`DROP TYPE IF EXISTS outbox_events_status_enum;`);
        await queryRunner.query(`DROP TABLE IF EXISTS processed_events;`);
        await queryRunner.query(`DROP TABLE IF EXISTS stripe_webhook_events;`);
        await queryRunner.query(`DROP TYPE IF EXISTS stripe_webhook_events_status_enum;`);
    }
}