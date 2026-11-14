import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource } from 'typeorm';

@Injectable()
export class InboxCleanupProcessor {
    private readonly logger = new Logger(InboxCleanupProcessor.name);
    private isCleaning = false;

    private readonly RETENTION_DAYS = 30;
    private readonly BATCH_SIZE = 1000;

    constructor(private readonly dataSource: DataSource) { }

    @Cron(CronExpression.EVERY_DAY_AT_3AM)
    async handleCleanup(): Promise<void> {
        if (this.isCleaning) {
            this.logger.warn('Cleanup job is already in progress, skipping iteration.');
            return;
        }

        this.isCleaning = true;
        const cutoffDate = new Date();
        cutoffDate.setDate(cutoffDate.getDate() - this.RETENTION_DAYS);

        this.logger.log(`Starting cleanup of processed events older than ${cutoffDate.toISOString()}...`);

        let totalDeleted = 0;

        try {
            while (true) {
                const result = await this.dataSource.query(
                    `
          WITH rows_to_delete AS (
            SELECT event_id
            FROM processed_events
            WHERE processed_at < $1
            LIMIT $2
          )
          DELETE FROM processed_events
          WHERE event_id IN (SELECT event_id FROM rows_to_delete);
          `,
                    [cutoffDate, this.BATCH_SIZE],
                );

                const deletedCount = result[1] ?? 0;
                totalDeleted += deletedCount;

                if (deletedCount < this.BATCH_SIZE) {
                    break;
                }

                await new Promise((resolve) => setTimeout(resolve, 50));
            }

            this.logger.log(`Inbox cleanup completed successfully. Total deleted records: ${totalDeleted}`);
        } catch (error: any) {
            this.logger.error(`Error during inbox cleanup: ${error.message}`, error.stack);
        } finally {
            this.isCleaning = false;
        }
    }
}