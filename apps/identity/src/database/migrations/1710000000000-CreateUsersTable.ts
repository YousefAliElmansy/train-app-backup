import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateIdentityTables1700000000000 implements MigrationInterface {
  name = 'CreateIdentityTables1700000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS citext;`);
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp";`);

    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE "user_role_enum" AS ENUM ('traveller', 'operator', 'conductor');
      EXCEPTION WHEN duplicate_object THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "user_status_enum" AS ENUM ('pending', 'active', 'suspended');
      EXCEPTION WHEN duplicate_object THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "user_locale_enum" AS ENUM ('ar', 'en');
      EXCEPTION WHEN duplicate_object THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "verification_channel_enum" AS ENUM ('email');
      EXCEPTION WHEN duplicate_object THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "verification_purpose_enum" AS ENUM ('signup', 'password_reset', 'change_contact');
      EXCEPTION WHEN duplicate_object THEN null; END $$;

      DO $$ BEGIN
        CREATE TYPE "outbox_status_enum" AS ENUM ('pending', 'published', 'dead');
      EXCEPTION WHEN duplicate_object THEN null; END $$;
    `);

    // 1. Users Table
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "users" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "email" citext NOT NULL,
        "phone" varchar(20) NOT NULL,
        "password_hash" text NOT NULL,
        "first_name" text NOT NULL,
        "last_name" text NOT NULL,
        "national_id_enc" bytea,
        "national_id_hash" bytea,
        "role" "user_role_enum" NOT NULL DEFAULT 'traveller',
        "status" "user_status_enum" NOT NULL DEFAULT 'pending',
        "email_verified_at" timestamptz,
        "locale" "user_locale_enum" NOT NULL DEFAULT 'ar',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_users_id" PRIMARY KEY ("id"),
        CONSTRAINT "uq_users_email" UNIQUE ("email"),
        CONSTRAINT "uq_users_phone" UNIQUE ("phone"),
        CONSTRAINT "uq_users_national_id_hash" UNIQUE ("national_id_hash")
      );
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_users_role_status" ON "users" ("role", "status");
      CREATE INDEX IF NOT EXISTS "idx_users_created_at" ON "users" ("created_at" DESC);
    `);

    // 2. Verification Codes
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "verification_codes" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "user_id" uuid NOT NULL,
        "channel" "verification_channel_enum" NOT NULL,
        "purpose" "verification_purpose_enum" NOT NULL,
        "code_hash" text NOT NULL,
        "expires_at" timestamptz NOT NULL,
        "attempts" int NOT NULL DEFAULT 0,
        "consumed_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "pk_verification_codes_id" PRIMARY KEY ("id"),
        CONSTRAINT "fk_verification_codes_user" FOREIGN KEY ("user_id")
          REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      );
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_verification_codes_user_id" ON "verification_codes" ("user_id");
      CREATE INDEX IF NOT EXISTS "idx_verification_codes_lookup"
        ON "verification_codes" ("user_id", "purpose", "created_at" DESC);
    `);

    // 3. Refresh Sessions
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "refresh_sessions" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "user_id" uuid NOT NULL,
        "family_id" uuid NOT NULL,
        "token_hash" text NOT NULL,
        "expires_at" timestamptz NOT NULL,
        "revoked_at" timestamptz,
        CONSTRAINT "pk_refresh_sessions_id" PRIMARY KEY ("id"),
        CONSTRAINT "uq_refresh_sessions_token_hash" UNIQUE ("token_hash"),
        CONSTRAINT "fk_refresh_sessions_user" FOREIGN KEY ("user_id") 
          REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      );
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_refresh_sessions_user_id" ON "refresh_sessions" ("user_id");
      CREATE INDEX IF NOT EXISTS "idx_refresh_sessions_family_id" ON "refresh_sessions" ("family_id");
    `);

    // 4. Revoked Tokens
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "revoked_tokens" (
        "jti" uuid NOT NULL,
        "user_id" uuid NOT NULL,
        "expires_at" timestamptz NOT NULL,
        "reason" text NOT NULL,
        CONSTRAINT "pk_revoked_tokens_jti" PRIMARY KEY ("jti"),
        CONSTRAINT "fk_revoked_tokens_user" FOREIGN KEY ("user_id") 
          REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      );
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_revoked_tokens_user_id" ON "revoked_tokens" ("user_id");
    `);

    // 5. Saved Passengers
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "saved_passengers" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "user_id" uuid NOT NULL,
        "first_name" text NOT NULL,
        "last_name" text NOT NULL,
        "national_id_enc" bytea NOT NULL,
        "national_id_hash" bytea NOT NULL,
        CONSTRAINT "pk_saved_passengers_id" PRIMARY KEY ("id"),
        CONSTRAINT "fk_saved_passengers_user" FOREIGN KEY ("user_id") 
          REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      );
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_saved_passengers_user_id" ON "saved_passengers" ("user_id");
      CREATE INDEX IF NOT EXISTS "idx_saved_passengers_national_id_hash" ON "saved_passengers" ("national_id_hash");
    `);

    // 6. Outbox Events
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

    // 7. Processed Events (Inbox / Idempotency)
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
    await queryRunner.query(`DROP TABLE IF EXISTS "saved_passengers";`);
    await queryRunner.query(`DROP TABLE IF EXISTS "revoked_tokens";`);
    await queryRunner.query(`DROP TABLE IF EXISTS "refresh_sessions";`);
    await queryRunner.query(`DROP TABLE IF EXISTS "verification_codes";`);

    await queryRunner.query(`DROP TABLE IF EXISTS "users";`);

    await queryRunner.query(`DROP TABLE IF EXISTS "processed_events";`);
    await queryRunner.query(`DROP TABLE IF EXISTS "outbox_events";`);

    await queryRunner.query(`DROP TYPE IF EXISTS "verification_purpose_enum";`);
    await queryRunner.query(`DROP TYPE IF EXISTS "verification_channel_enum";`);
    await queryRunner.query(`DROP TYPE IF EXISTS "user_locale_enum";`);
    await queryRunner.query(`DROP TYPE IF EXISTS "user_status_enum";`);
    await queryRunner.query(`DROP TYPE IF EXISTS "user_role_enum";`);
    await queryRunner.query(`DROP TYPE IF EXISTS "outbox_status_enum";`);
  }
}