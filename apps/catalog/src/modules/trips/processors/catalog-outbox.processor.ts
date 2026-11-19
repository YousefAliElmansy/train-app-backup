import {
    Injectable,
    Logger,
    OnModuleDestroy,
    OnModuleInit,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import * as amqp from 'amqplib';
import { OutboxEvent, OutboxStatus } from 'libs/outbox/src';

@Injectable()
export class CatalogOutboxProcessor implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(CatalogOutboxProcessor.name);
    private connection: amqp.ChannelModel | null = null;
    private channel: amqp.ConfirmChannel | null = null;
    private isProcessing = false;

    static readonly EXCHANGE_NAME = 'enr.events';
    private readonly MAX_RETRIES = 5;

    constructor(private readonly dataSource: DataSource) { }

    async onModuleInit(): Promise<void> {
        await this.ensureConnected();
    }

    async onModuleDestroy(): Promise<void> {
        try {
            await this.channel?.close();
            await this.connection?.close();
        } catch {
            // ignore close errors on shutdown
        }
    }

    private async ensureConnected(): Promise<boolean> {
        if (this.channel) return true;

        const rabbitUrl =
            process.env.RABBITMQ_URL || 'amqp://guest:guest@rabbitmq:5672';

        try {
            this.connection = await amqp.connect(rabbitUrl);
            this.connection.on('error', () => {
                this.channel = null;
                this.connection = null;
            });
            this.connection.on('close', () => {
                this.channel = null;
                this.connection = null;
            });

            this.channel = await this.connection.createConfirmChannel();
            await this.channel.assertExchange(
                CatalogOutboxProcessor.EXCHANGE_NAME,
                'topic',
                { durable: true },
            );
            return true;
        } catch (err) {
            this.logger.warn(
                `RabbitMQ connection pending (${(err as Error).message})`,
            );
            this.channel = null;
            this.connection = null;
            return false;
        }
    }

    @Cron(CronExpression.EVERY_5_SECONDS)
    async relayOutboxEvents(): Promise<void> {
        if (this.isProcessing) return;
        this.isProcessing = true;

        try {
            const ready = await this.ensureConnected();
            if (!ready || !this.channel) return;

            const queryRunner = this.dataSource.createQueryRunner();
            await queryRunner.connect();
            await queryRunner.startTransaction();

            try {
                const pendingEvents = await queryRunner.manager
                    .createQueryBuilder(OutboxEvent, 'outbox')
                    .setLock('pessimistic_write')
                    .setOnLocked('skip_locked')
                    .where('outbox.status = :status', { status: OutboxStatus.PENDING })
                    .orderBy('outbox.seq', 'ASC')
                    .limit(100)
                    .getMany();

                if (pendingEvents.length === 0) {
                    await queryRunner.commitTransaction();
                    return;
                }

                for (const event of pendingEvents) {
                    try {
                        const exchange =
                            event.destination_exchange ||
                            CatalogOutboxProcessor.EXCHANGE_NAME;

                        await new Promise<void>((resolve, reject) => {
                            this.channel!.publish(
                                exchange,
                                event.routing_key,
                                Buffer.from(JSON.stringify(event.payload)),
                                {
                                    persistent: true,
                                    messageId: event.event_id,
                                    contentType: 'application/json',
                                    headers: {
                                        ...event.headers,
                                        id: event.event_id,
                                        eventType: event.event_type,
                                        aggregateId: event.aggregate_id,
                                    },
                                },
                                (err) => (err ? reject(err) : resolve()),
                            );
                        });

                        event.status = OutboxStatus.PUBLISHED;
                        await queryRunner.manager.save(OutboxEvent, event);
                    } catch (pubErr) {
                        const retries = (event.headers?.retryCount ?? 0) + 1;
                        event.headers = {
                            ...event.headers,
                            retryCount: retries,
                            lastError: (pubErr as Error).message,
                        };
                        if (retries >= this.MAX_RETRIES) {
                            event.status = OutboxStatus.DEAD;
                        }
                        await queryRunner.manager.save(OutboxEvent, event);
                    }
                }

                await queryRunner.commitTransaction();
                this.logger.log(
                    `Published ${pendingEvents.length} catalog outbox event(s) to [${CatalogOutboxProcessor.EXCHANGE_NAME}]`,
                );
            } catch (err) {
                await queryRunner.rollbackTransaction();
                this.logger.error(`Outbox batch error: ${(err as Error).message}`);
            } finally {
                await queryRunner.release();
            }
        } finally {
            this.isProcessing = false;
        }
    }
}