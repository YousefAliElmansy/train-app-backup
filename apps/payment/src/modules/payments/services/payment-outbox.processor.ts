import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import * as amqp from 'amqplib';
import { OutboxEvent, OutboxStatus } from 'libs/outbox/src';

@Injectable()
export class PaymentOutboxProcessor implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(PaymentOutboxProcessor.name);
    private connection: amqp.ChannelModel | null = null;
    private channel: amqp.ConfirmChannel | null = null;
    private isProcessing = false;

    constructor(
        private readonly dataSource: DataSource,
        private readonly config: ConfigService,
    ) { }

    async onModuleInit(): Promise<void> {
        await this.ensureChannel();
    }

    async onModuleDestroy(): Promise<void> {
        try {
            await this.channel?.close();
            await this.connection?.close();
        } catch {
            // ignore shutdown errors
        }
    }

    private async ensureChannel(): Promise<amqp.ConfirmChannel> {
        if (this.channel) {
            return this.channel;
        }

        const rmqUrl =
            this.config.get<string>('payment.rabbitmq.url') ??
            this.config.get<string>('RABBITMQ_URL') ??
            'amqp://guest:guest@localhost:5672';

        this.connection = await amqp.connect(rmqUrl);
        this.connection.on('close', () => {
            this.channel = null;
            this.connection = null;
        });
        this.connection.on('error', (err) => {
            this.logger.warn(`RabbitMQ connection error: ${err.message}`);
            this.channel = null;
        });

        this.channel = await this.connection.createConfirmChannel();
        await this.channel.assertExchange('enr.events', 'topic', { durable: true });
        return this.channel;
    }

    @Cron(CronExpression.EVERY_SECOND)
    async processPendingEvents(): Promise<void> {
        if (this.isProcessing) {
            return;
        }
        this.isProcessing = true;

        try {
            const publishedCount = await this.dataSource.transaction(async (em) => {
                await em.query(`SET LOCAL statement_timeout = '15000'`);

                const pending: OutboxEvent[] = await em
                    .createQueryBuilder(OutboxEvent, 'e')
                    .setLock('pessimistic_write')
                    .setOnLocked('skip_locked')
                    .where('e.status = :status', { status: OutboxStatus.PENDING })
                    .orderBy('e.seq', 'ASC')
                    .limit(50)
                    .getMany();

                if (pending.length === 0) {
                    return 0;
                }

                const ch = await this.ensureChannel();
                const publishedIds: string[] = [];

                for (const event of pending) {
                    const exchange = event.destination_exchange || 'enr.events';
                    const body = Buffer.from(
                        JSON.stringify({
                            eventId: event.event_id,
                            eventType: event.event_type,
                            eventVersion: event.event_version,
                            aggregateType: event.aggregate_type,
                            aggregateId: event.aggregate_id,
                            occurredAt: event.occurred_at,
                            payload: event.payload,
                        }),
                    );

                    ch.publish(exchange, event.routing_key, body, {
                        persistent: true,
                        contentType: 'application/json',
                        messageId: event.event_id,
                        type: event.event_type,
                        headers: {
                            ...(event.headers ?? {}),
                            event_id: event.event_id,
                            event_type: event.event_type,
                        },
                    });

                    publishedIds.push(event.event_id);
                }

                await ch.waitForConfirms();

                await em
                    .createQueryBuilder()
                    .update(OutboxEvent)
                    .set({ status: OutboxStatus.PUBLISHED })
                    .where('event_id IN (:...ids)', { ids: publishedIds })
                    .execute();

                return publishedIds.length;
            });

            if (publishedCount > 0) {
                this.logger.log(`Published ${publishedCount} payment outbox event(s) to [enr.events]`);
            }
        } catch (err) {
            this.channel = null;
            this.logger.error(`PaymentOutboxProcessor cycle failed: ${(err as Error).message}`);
        } finally {
            this.isProcessing = false;
        }
    }
}