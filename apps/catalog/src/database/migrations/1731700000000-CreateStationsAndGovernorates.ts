import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateStationsAndGovernorates1731700000000 implements MigrationInterface {
    name = 'CreateStationsAndGovernorates1731700000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp";`);

        await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE "outbox_status_enum" AS ENUM ('pending', 'published', 'dead');
      EXCEPTION WHEN duplicate_object THEN null; END $$;
    `);

        await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "governorates" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "code" varchar(20) NOT NULL,
        "name_ar" text NOT NULL,
        "name_en" text NOT NULL,
        "normalized_name_ar" text NOT NULL,
        "normalized_name_en" text NOT NULL,
        "display_order" int NOT NULL DEFAULT 0,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_governorates_id" PRIMARY KEY ("id"),
        CONSTRAINT "uq_governorates_code" UNIQUE ("code")
      );
    `);

        await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "stations" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "code" varchar(10) NOT NULL,
        "governorate_id" uuid NOT NULL,
        "name_ar" text NOT NULL,
        "name_en" text NOT NULL,
        "city_ar" text NOT NULL,
        "city_en" text NOT NULL,
        "normalized_name_ar" text NOT NULL,
        "normalized_name_en" text NOT NULL,
        "normalized_city_ar" text NOT NULL,
        "normalized_city_en" text NOT NULL,
        "aliases" jsonb NOT NULL DEFAULT '[]',
        "is_active" boolean NOT NULL DEFAULT true,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_stations_id" PRIMARY KEY ("id"),
        CONSTRAINT "uq_stations_code" UNIQUE ("code"),
        CONSTRAINT "fk_stations_governorate" FOREIGN KEY ("governorate_id")
          REFERENCES "governorates"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
      );
    `);

        await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_stations_governorate_active"
        ON "stations" ("governorate_id", "is_active");
    `);

        await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "outbox_events" (
        "seq" BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        "event_id" UUID NOT NULL UNIQUE,
        "event_type" TEXT NOT NULL,
        "event_version" INT NOT NULL DEFAULT 1,
        "destination_exchange" TEXT,
        "routing_key" TEXT NOT NULL,
        "aggregate_type" TEXT NOT NULL,
        "aggregate_id" UUID NOT NULL,
        "aggregate_version" INT DEFAULT 1,
        "payload" JSONB NOT NULL,
        "headers" JSONB NOT NULL,
        "occurred_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "status" "outbox_status_enum" NOT NULL DEFAULT 'pending'
      );
    `);

        await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_outbox_events_occurred_at" ON "outbox_events" ("occurred_at" DESC);
      CREATE INDEX IF NOT EXISTS "idx_outbox_events_status" ON "outbox_events" ("status");
    `);

        await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "processed_events" (
        "event_id" UUID NOT NULL,
        "handler_name" VARCHAR(100) NOT NULL,
        "processed_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "pk_processed_events" PRIMARY KEY ("event_id", "handler_name")
      );
    `);

        await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_processed_events_processed_at" ON "processed_events" ("processed_at");
    `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE IF EXISTS "stations";`);
        await queryRunner.query(`DROP TABLE IF EXISTS "governorates";`);
        await queryRunner.query(`DROP TABLE IF EXISTS "processed_events";`);
        await queryRunner.query(`DROP TABLE IF EXISTS "outbox_events";`);
        await queryRunner.query(`DROP TYPE IF EXISTS "outbox_status_enum";`);
    }
}