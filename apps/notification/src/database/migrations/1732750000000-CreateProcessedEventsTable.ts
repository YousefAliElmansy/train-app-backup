import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateProcessedEventsTable1732750000000 implements MigrationInterface {
  name = 'CreateProcessedEventsTable1732750000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "processed_events" (
        "event_id" uuid NOT NULL,
        "handler_name" varchar(100) NOT NULL,
        "processed_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_processed_events" PRIMARY KEY ("event_id", "handler_name")
      );
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_processed_events_processed_at"
        ON "processed_events" ("processed_at");
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "idx_processed_events_processed_at";
    `);

    await queryRunner.query(`
      DROP TABLE IF EXISTS "processed_events";
    `);
  }
}