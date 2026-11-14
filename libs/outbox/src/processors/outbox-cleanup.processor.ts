import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { OutboxStatus } from '../entities/outbox-event.entity';

@Injectable()
export class OutboxCleanupProcessor {
    private readonly logger = new Logger(OutboxCleanupProcessor.name);
    private isCleaning = false;

    private readonly RETENTION_DAYS = 7;
    private readonly BATCH_SIZE = 1000;

    constructor(private readonly dataSource: DataSource) { }

    @Cron(CronExpression.EVERY_DAY_AT_3AM)
    async handleCleanup(): Promise<void> {
        if (this.isCleaning) {
            this.logger.warn('Outbox cleanup job is already in progress, skipping iteration.');
            return;
        }

        this.isCleaning = true;
        const cutoffDate = new Date();
        cutoffDate.setDate(cutoffDate.getDate() - this.RETENTION_DAYS);

        this.logger.log(`Starting cleanup of published outbox events older than ${cutoffDate.toISOString()}...`);

        let totalDeleted = 0;

        try {
            while (true) {
                const result = await this.dataSource.query(
                    `
          WITH rows_to_delete AS (
            SELECT seq
            FROM outbox_events
            WHERE status = $1 AND published_at < $2
            LIMIT $3
          )
          DELETE FROM outbox_events
          WHERE seq IN (SELECT seq FROM rows_to_delete);
          `,
                    [OutboxStatus.PUBLISHED, cutoffDate, this.BATCH_SIZE],
                );

                const deletedCount = result[1] ?? 0;
                totalDeleted += deletedCount;

                if (deletedCount < this.BATCH_SIZE) {
                    break;
                }

                await new Promise((resolve) => setTimeout(resolve, 50));
            }

            this.logger.log(`Outbox cleanup completed successfully. Total deleted records: ${totalDeleted}`);
        } catch (error: any) {
            this.logger.error(`Error during outbox cleanup: ${error.message}`, error.stack);
        } finally {
            this.isCleaning = false;
        }
    }
}