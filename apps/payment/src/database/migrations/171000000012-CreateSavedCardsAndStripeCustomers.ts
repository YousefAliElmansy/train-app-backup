import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateSavedCardsAndStripeCustomers1710000000120 implements MigrationInterface {
    name = 'CreateSavedCardsAndStripeCustomers1710000000120';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS "stripe_customers" (
                "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
                "traveller_id" uuid NOT NULL,
                "stripe_customer_id" character varying(255) NOT NULL,
                "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
                "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
                CONSTRAINT "PK_stripe_customers_id" PRIMARY KEY ("id"),
                CONSTRAINT "UQ_stripe_customers_traveller_id" UNIQUE ("traveller_id"),
                CONSTRAINT "UQ_stripe_customers_stripe_customer_id" UNIQUE ("stripe_customer_id")
            )
        `);

        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS "saved_cards" (
                "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
                "traveller_id" uuid NOT NULL,
                "stripe_customer_id" character varying(255) NOT NULL,
                "stripe_payment_method_id" character varying(255) NOT NULL,
                "card_fingerprint" character varying(255),
                "brand" character varying(32) NOT NULL,
                "last4" character varying(4) NOT NULL,
                "exp_month" integer NOT NULL,
                "exp_year" integer NOT NULL,
                "holder_name" character varying(120) NOT NULL,
                "is_default" boolean NOT NULL DEFAULT false,
                "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
                "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
                CONSTRAINT "PK_saved_cards_id" PRIMARY KEY ("id"),
                CONSTRAINT "UQ_saved_cards_payment_method_id" UNIQUE ("stripe_payment_method_id")
            )
        `);

        await queryRunner.query(`
            CREATE INDEX IF NOT EXISTS "IDX_saved_cards_traveller_id"
            ON "saved_cards" ("traveller_id")
        `);

        await queryRunner.query(`
            CREATE UNIQUE INDEX IF NOT EXISTS "UQ_saved_cards_traveller_fingerprint"
            ON "saved_cards" ("traveller_id", "card_fingerprint")
            WHERE "card_fingerprint" IS NOT NULL
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX IF EXISTS "UQ_saved_cards_traveller_fingerprint"`);
        await queryRunner.query(`DROP INDEX IF EXISTS "IDX_saved_cards_traveller_id"`);
        await queryRunner.query(`DROP TABLE IF EXISTS "saved_cards"`);
        await queryRunner.query(`DROP TABLE IF EXISTS "stripe_customers"`);
    }
}