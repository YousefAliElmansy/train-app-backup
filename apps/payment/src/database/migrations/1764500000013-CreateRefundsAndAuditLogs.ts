import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateRefundsAndAuditLogs1764500000013 implements MigrationInterface {
    name = 'CreateRefundsAndAuditLogs1764500000013';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            DO $$ BEGIN
                CREATE TYPE "public"."refunds_status_enum" AS ENUM ('pending', 'processing', 'refunded', 'failed');
            EXCEPTION
                WHEN duplicate_object THEN null;
            END $$;
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS "refunds" (
                "id" uuid NOT NULL DEFAULT gen_random_uuid(),
                "idempotency_key" varchar(255) NOT NULL,
                "payment_id" uuid NOT NULL,
                "booking_id" uuid NOT NULL,
                "ticket_id" uuid NULL,
                "traveller_id" uuid NULL,
                "provider" varchar(32) NOT NULL DEFAULT 'test-double',
                "provider_intent_id" varchar(255) NULL,
                "provider_refund_id" varchar(255) NULL,
                "amount_piasters" integer NOT NULL,
                "currency" varchar(8) NOT NULL DEFAULT 'EGP',
                "outcome_code" varchar(64) NULL,
                "reason" varchar(64) NULL,
                "status" "public"."refunds_status_enum" NOT NULL DEFAULT 'pending',
                "attempt_count" integer NOT NULL DEFAULT 0,
                "failure_reason" text NULL,
                "refunded_at" timestamptz NULL,
                "failed_at" timestamptz NULL,
                "created_at" timestamptz NOT NULL DEFAULT now(),
                "updated_at" timestamptz NOT NULL DEFAULT now(),
                CONSTRAINT "PK_refunds" PRIMARY KEY ("id"),
                CONSTRAINT "UQ_refunds_idempotency_key" UNIQUE ("idempotency_key")
            );
        `);

        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_refunds_payment_id" ON "refunds" ("payment_id");`);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_refunds_booking_id" ON "refunds" ("booking_id");`);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_refunds_ticket_id" ON "refunds" ("ticket_id");`);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_refunds_provider_refund_id" ON "refunds" ("provider_refund_id");`);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_refunds_status" ON "refunds" ("status");`);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS "refund_audit_logs" (
                "id" uuid NOT NULL DEFAULT gen_random_uuid(),
                "refund_id" uuid NOT NULL,
                "actor_type" varchar(32) NOT NULL,
                "actor_id" varchar(128) NULL,
                "from_status" varchar(32) NULL,
                "to_status" varchar(32) NOT NULL,
                "provider_refund_id" varchar(255) NULL,
                "note" text NULL,
                "metadata" jsonb NULL,
                "created_at" timestamptz NOT NULL DEFAULT now(),
                CONSTRAINT "PK_refund_audit_logs" PRIMARY KEY ("id")
            );
        `);

        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_refund_audit_logs_refund_id" ON "refund_audit_logs" ("refund_id");`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE IF EXISTS "refund_audit_logs";`);
        await queryRunner.query(`DROP TABLE IF EXISTS "refunds";`);
        await queryRunner.query(`DROP TYPE IF EXISTS "public"."refunds_status_enum";`);
    }
}