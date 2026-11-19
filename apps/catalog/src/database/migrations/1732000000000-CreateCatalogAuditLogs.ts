import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCatalogAuditLogs1732000000000 implements MigrationInterface {
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "catalog_audit_logs" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "actor_id" uuid NOT NULL,
        "actor_role" varchar(30) NOT NULL DEFAULT 'OPERATOR',
        "action" varchar(60) NOT NULL,
        "entity_type" varchar(50) NOT NULL,
        "entity_id" uuid NOT NULL,
        "before_state" jsonb NULL,
        "after_state" jsonb NULL,
        "reason" varchar(255) NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_catalog_audit_logs" PRIMARY KEY ("id")
      );
      CREATE INDEX IF NOT EXISTS "IDX_catalog_audit_entity" ON "catalog_audit_logs" ("entity_type", "entity_id");
      CREATE INDEX IF NOT EXISTS "IDX_catalog_audit_actor" ON "catalog_audit_logs" ("actor_id", "created_at" DESC);
    `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE IF EXISTS "catalog_audit_logs";`);
    }
}