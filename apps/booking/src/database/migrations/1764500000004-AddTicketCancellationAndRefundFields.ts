import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddTicketCancellationAndRefundFields1764500000004
    implements MigrationInterface {
    name = 'AddTicketCancellationAndRefundFields1764500000004';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            DO $$ BEGIN
                CREATE TYPE "public"."tickets_refund_status_enum" AS ENUM ('NONE', 'PENDING', 'REFUNDED');
            EXCEPTION
                WHEN duplicate_object THEN null;
            END $$;
        `);

        await queryRunner.query(`
            ALTER TABLE "tickets"
                ADD COLUMN IF NOT EXISTS "cancelled_at" timestamptz NULL,
                ADD COLUMN IF NOT EXISTS "refund_status" "public"."tickets_refund_status_enum" NOT NULL DEFAULT 'NONE',
                ADD COLUMN IF NOT EXISTS "refund_amount_piasters" int NULL,
                ADD COLUMN IF NOT EXISTS "refund_date_cairo" varchar(32) NULL,
                ADD COLUMN IF NOT EXISTS "refund_delay_code" varchar(64) NULL,
                ADD COLUMN IF NOT EXISTS "fee_share_piasters" int NOT NULL DEFAULT 0;
        `);

        await queryRunner.query(`
            ALTER TABLE "bookings"
                ADD COLUMN IF NOT EXISTS "cancelled_at" timestamptz NULL;
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS "cancellation_idempotency_keys" (
                "id" uuid NOT NULL DEFAULT gen_random_uuid(),
                "idempotency_key" varchar(128) NOT NULL,
                "traveller_id" uuid NOT NULL,
                "ticket_id" uuid NOT NULL,
                "response_payload" jsonb NOT NULL,
                "created_at" timestamptz NOT NULL DEFAULT now(),
                CONSTRAINT "PK_cancellation_idempotency_keys" PRIMARY KEY ("id"),
                CONSTRAINT "UQ_cancellation_idempotency_key" UNIQUE ("idempotency_key")
            );
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE IF EXISTS "cancellation_idempotency_keys";`);
        await queryRunner.query(`ALTER TABLE "bookings" DROP COLUMN IF EXISTS "cancelled_at";`);
        await queryRunner.query(`
            ALTER TABLE "tickets"
                DROP COLUMN IF EXISTS "fee_share_piasters",
                DROP COLUMN IF EXISTS "refund_delay_code",
                DROP COLUMN IF EXISTS "refund_date_cairo",
                DROP COLUMN IF EXISTS "refund_amount_piasters",
                DROP COLUMN IF EXISTS "refund_status",
                DROP COLUMN IF EXISTS "cancelled_at";
        `);
        await queryRunner.query(`DROP TYPE IF EXISTS "public"."tickets_refund_status_enum";`);
    }
}