import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import * as amqp from 'amqplib';
import { PaymentCaptureHandler } from '../handlers/payment-capture.handler';
import { PaymentFailureAndRefundHandler } from '../handlers/payment-failure-refund.handler';
import { Booking } from '../entities/booking.entity';


const UUID_REGEX =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const BOUND_ROUTING_KEYS = [
    'payment.payment.captured',
    'payment.payment.failed',
    'payment.payment.cancelled',
    'payment.refund.completed',
    'payment.refund.failed',
];

@Injectable()
export class PaymentEventsConsumer implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(PaymentEventsConsumer.name);
    private readonly consumerName = PaymentEventsConsumer.name;
    private connection: amqp.ChannelModel | null = null;
    private channel: amqp.Channel | null = null;
    private readonly queueName = 'booking_events_queue';
    private readonly dlxExchange = 'enr.events.dlx';

    constructor(
        private readonly dataSource: DataSource,
        private readonly config: ConfigService,
        private readonly captureHandler: PaymentCaptureHandler,
        private readonly failureRefundHandler: PaymentFailureAndRefundHandler,
    ) { }

    async onModuleInit(): Promise<void> {
        try {
            const rmqUrl =
                this.config.get<string>('booking.rabbitmq.url') ??
                this.config.get<string>('RABBITMQ_URL') ??
                'amqp://guest:guest@localhost:5672';

            this.connection = await amqp.connect(rmqUrl);
            this.channel = await this.connection.createChannel();

            const dlqName = `${this.queueName}.dlq`;
            const dlqRoutingKey = `${this.queueName}.dead`;

            await this.channel.assertExchange('enr.events', 'topic', { durable: true });
            await this.channel.assertExchange(this.dlxExchange, 'direct', { durable: true });
            await this.channel.assertQueue(dlqName, { durable: true });
            await this.channel.bindQueue(dlqName, this.dlxExchange, dlqRoutingKey);
            await this.channel.assertQueue(this.queueName, {
                durable: true,
                arguments: {
                    'x-dead-letter-exchange': this.dlxExchange,
                    'x-dead-letter-routing-key': dlqRoutingKey,
                },
            });

            for (const key of BOUND_ROUTING_KEYS) {
                await this.channel.bindQueue(this.queueName, 'enr.events', key);
            }

            await this.channel.prefetch(10);
            await this.channel.consume(this.queueName, async (msg) => {
                if (!msg) return;
                try {
                    await this.handleMessage(msg);
                    this.channel?.ack(msg);
                } catch (err) {
                    this.logger.error(
                        `Failed handling payment event [${msg.fields.routingKey}]; sending to DLQ: ${(err as Error).message}`,
                    );
                    this.channel?.nack(msg, false, false);
                }
            });

            this.logger.log(`Listening on [${this.queueName}] (DLQ: [${dlqName}])`);
        } catch (err) {
            this.logger.error(`Failed to initialize PaymentEventsConsumer: ${(err as Error).message}`);
        }
    }

    async onModuleDestroy(): Promise<void> {
        try {
            await this.channel?.close();
            await this.connection?.close();
        } catch {
            // ignore shutdown errors
        }
    }

    private async handleMessage(msg: amqp.ConsumeMessage): Promise<void> {
        const routingKey = msg.fields.routingKey;
        const raw = JSON.parse(msg.content.toString('utf8'));
        const eventId: string | undefined = raw?.eventId ?? msg.properties?.messageId;
        const payload = raw?.payload ?? raw ?? {};
        const bookingId: string | undefined = payload.bookingId;

        if (!bookingId) {
            this.logger.warn(`Received [${routingKey}] without bookingId; acking and skipping`);
            return;
        }

        if (eventId && (await this.isAlreadyProcessed(eventId))) {
            return;
        }

        const booking = await this.dataSource.getRepository(Booking).findOne({ where: { id: bookingId } });
        if (!booking) {
            this.logger.warn(`Booking [${bookingId}] not found for event [${routingKey}]`);
            return;
        }

        switch (routingKey) {
            case 'payment.payment.captured':
                await this.captureHandler.handle(booking, payload);
                break;
            case 'payment.payment.failed':
                await this.failureRefundHandler.handlePaymentFailed(booking, payload);
                break;
            case 'payment.payment.cancelled':
                await this.failureRefundHandler.handlePaymentCancelled(booking);
                break;
            case 'payment.refund.completed':
                await this.failureRefundHandler.handleRefundCompleted(booking, payload);
                break;
            case 'payment.refund.failed':
                await this.failureRefundHandler.handleRefundFailed(booking, payload);
                break;
        }

        if (eventId) {
            await this.markProcessed(eventId);
        }
    }

    private async isAlreadyProcessed(eventId: string): Promise<boolean> {
        if (!UUID_REGEX.test(eventId)) return false;
        const rows = await this.dataSource.query(
            `SELECT event_id FROM processed_events WHERE event_id = $1::uuid AND consumer_name = $2 LIMIT 1`,
            [eventId, this.consumerName],
        );
        return Array.isArray(rows) && rows.length > 0;
    }

    private async markProcessed(eventId: string): Promise<void> {
        if (!UUID_REGEX.test(eventId)) return;
        await this.dataSource.query(
            `INSERT INTO processed_events (event_id, consumer_name)
             VALUES ($1::uuid, $2)
             ON CONFLICT (event_id) DO NOTHING`,
            [eventId, this.consumerName],
        );
    }
}