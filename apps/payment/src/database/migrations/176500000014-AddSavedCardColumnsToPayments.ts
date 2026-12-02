import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

export class AddSavedCardColumnsToPayments1765000000140 implements MigrationInterface {
    name = 'AddSavedCardColumnsToPayments1765000000140';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.addColumns('payments', [
            new TableColumn({
                name: 'saved_card_id',
                type: 'uuid',
                isNullable: true,
            }),
            new TableColumn({
                name: 'card_brand',
                type: 'varchar',
                length: '32',
                isNullable: true,
            }),
            new TableColumn({
                name: 'card_last4',
                type: 'varchar',
                length: '4',
                isNullable: true,
            }),
        ]);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.dropColumn('payments', 'card_last4');
        await queryRunner.dropColumn('payments', 'card_brand');
        await queryRunner.dropColumn('payments', 'saved_card_id');
    }
}