import { DataSource, EntityManager } from 'typeorm';
import { InboxService } from '../services/inbox.service';

export interface IdempotentConsumerOptions {
    handlerName?: string;
    getEventId?: (payload: any, ...args: any[]) => string;
}

export function IdempotentConsumer(options?: IdempotentConsumerOptions) {
    return function (
        target: any,
        propertyKey: string,
        descriptor: PropertyDescriptor,
    ) {
        const originalMethod = descriptor.value;

        descriptor.value = async function (...args: any[]) {
            const dataSource: DataSource =
                (this as any).dataSource || (this as any).inboxService?.dataSource;

            const inboxService: InboxService = (this as any).inboxService;

            if (!dataSource || !inboxService) {
                throw new Error(
                    `[IdempotentConsumer] Target class ${target.constructor.name} must inject both 'DataSource' and 'InboxService' to use @IdempotentConsumer.`,
                );
            }

            const firstArg = args[0] || {};
            const secondArg = args[1] || {};

            const eventId: string = options?.getEventId
                ? options.getEventId(firstArg, ...args)
                : firstArg.eventId ||
                firstArg.event_id ||
                secondArg?.properties?.messageId;

            if (!eventId) {
                throw new Error(
                    `[IdempotentConsumer] Could not extract eventId for method ${propertyKey} in ${target.constructor.name}.`,
                );
            }

            const handlerName =
                options?.handlerName || `${target.constructor.name}.${propertyKey}`;

            const queryRunner = dataSource.createQueryRunner();
            await queryRunner.connect();
            await queryRunner.startTransaction();

            try {
                const executed = await inboxService.executeOnce(
                    queryRunner.manager,
                    eventId,
                    handlerName,
                    async () => {
                        await originalMethod.apply(this, [
                            ...args,
                            queryRunner.manager as EntityManager,
                        ]);
                    },
                );

                await queryRunner.commitTransaction();
                return executed;
            } catch (err: any) {
                await queryRunner.rollbackTransaction();
                throw err;
            } finally {
                await queryRunner.release();
            }
        };

        return descriptor;
    };
}