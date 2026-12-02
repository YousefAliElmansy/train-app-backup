import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddReleaseReasonToInvHolds1710000000002 implements MigrationInterface {
    name = 'AddReleaseReasonToInvHolds1710000000002';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            ALTER TABLE "inv_holds"
            ADD COLUMN IF NOT EXISTS "release_reason" TEXT NULL;
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            ALTER TABLE "inv_holds"
            DROP COLUMN IF EXISTS "release_reason";
        `);
    }
}