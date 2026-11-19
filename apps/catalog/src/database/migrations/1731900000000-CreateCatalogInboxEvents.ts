import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCatalogInboxEvents1731900000000 implements MigrationInterface {
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "catalog_inbox_events" (
        "event_id" varchar(128) PRIMARY KEY,
        "event_type" varchar(100) NOT NULL,
        "processed_at" timestamptz NOT NULL DEFAULT now()
      );
    `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE IF EXISTS "catalog_inbox_events";`);
    }
}