import { MigrationInterface, QueryRunner } from 'typeorm';

export class EnhanceProfileAndPassengers1710000000001 implements MigrationInterface {
    name = 'EnhanceProfileAndPassengers1710000000001';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
      ALTER TABLE "users"
        ALTER COLUMN "phone" DROP NOT NULL,
        ADD COLUMN IF NOT EXISTS "profile_completed_at" timestamptz;
    `);

        await queryRunner.query(`
      ALTER TABLE "saved_passengers"
        ADD COLUMN IF NOT EXISTS "is_self" boolean NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS "is_locked" boolean NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS "created_at" timestamptz NOT NULL DEFAULT now();
    `);

        await queryRunner.query(`
      DO $$ BEGIN
        ALTER TABLE "saved_passengers"
          ADD CONSTRAINT "uq_saved_passengers_user_national_id" UNIQUE ("user_id", "national_id_hash");
      EXCEPTION WHEN duplicate_object THEN null; END $$;
    `);

        await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_saved_passengers_one_self_per_user"
        ON "saved_passengers" ("user_id") WHERE "is_self" = true;
    `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX IF EXISTS "uq_saved_passengers_one_self_per_user";`);
        await queryRunner.query(`ALTER TABLE "saved_passengers" DROP CONSTRAINT IF EXISTS "uq_saved_passengers_user_national_id";`);
        await queryRunner.query(`
      ALTER TABLE "saved_passengers"
        DROP COLUMN IF EXISTS "created_at",
        DROP COLUMN IF EXISTS "is_locked",
        DROP COLUMN IF EXISTS "is_self";
    `);
        await queryRunner.query(`
      ALTER TABLE "users"
        DROP COLUMN IF EXISTS "profile_completed_at";
    `);
    }
}