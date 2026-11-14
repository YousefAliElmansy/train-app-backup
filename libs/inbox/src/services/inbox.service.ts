import { Injectable, Logger } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { ProcessedEvent } from '../entities/processed-event.entity';

@Injectable()
export class InboxService {
    private readonly logger = new Logger(InboxService.name);

    async executeOnce(
        manager: EntityManager,
        eventId: string,
        handlerName: string,
        action: () => Promise<void>,
    ): Promise<boolean> {
        try {
            await manager
                .createQueryBuilder()
                .insert()
                .into(ProcessedEvent)
                .values({
                    event_id: eventId,
                    handler_name: handlerName,
                })
                .execute();
        } catch (error: any) {
            if (error.code === '23505') {
                this.logger.warn(
                    `[Inbox] Duplicate event detected: ${eventId} for handler: ${handlerName}. Skipping execution.`,
                );
                return false;
            }
            throw error;
        }

        await action();
        return true;
    }
}