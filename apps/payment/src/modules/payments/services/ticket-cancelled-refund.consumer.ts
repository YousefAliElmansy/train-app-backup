import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as amqp from 'amqplib';
import { CreateRefundUseCase } from '../use-cases/create-refund.use-case';
import { RefundActorType } from '../entities/refund-audit-log.entity';

export interface TicketCancelledPayload {
    ticketId: string;
    ticketNumber?: string;
    bookingId: string;
    bookingReference?: string;
    travellerId?: string;
    paymentId?: string | null;
    providerIntentId?: string | null;
    currency?: string;
    farePiasters?: number;
    feeSharePiasters?: number;
    refundPercent?: number;
    refundAmountPiasters: number;
    outcomeCode?: string;
    cancelledAt?: string;
}

@Injectable()
export class TicketCancelledRefundConsumer implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(TicketCancelledRefundConsumer.name);
    private connection: amqp.ChannelModel | null = null;
    private channel: amqp.Channel | null = null;

    constructor(
        private readonly configService: ConfigService,
        private readonly createRefundUseCase: CreateRefundUseCase,
    ) { }

    async onModuleInit(): Promise<void> {
        const enabled = this.configService.get<string>('payment.refundConsumer.enabled', 'true');
        if (enabled === 'false') {
            this.logger.log('TicketCancelledRefundConsumer is disabled via config.');
            return;
        }

        try {
            const rmqUrl =
                this.configService.get<string>('payment.rabbitmq.url') ??
                this.configService.get<string>('RABBITMQ_URL') ??
                'amqp://guest:guest@localhost:5672';

            this.connection = await amqp.connect(rmqUrl);
            this.connection.on('error', (err) => {
                this.logger.warn(`RabbitMQ consumer connection error: ${err.message}`);
            });

            this.channel = await this.connection.createChannel();
            const exchange = 'enr.events';
            const dlx = 'enr.events.dlx';
            const queue = 'payment_events_queue';
            const dlq = 'payment_events_queue.dlq';
            const routingKey = 'ticket.cancelled';

            await this.channel.assertExchange(exchange, 'topic', { durable: true });
            await this.channel.assertExchange(dlx, 'direct', { durable: true });
            await this.channel.assertQueue(dlq, { durable: true });
            await this.channel.bindQueue(dlq, dlx, 'payment_events_queue.dead');
            await this.channel.assertQueue(queue, {
                durable: true,
                arguments: {
                    'x-dead-letter-exchange': dlx,
                    'x-dead-letter-routing-key': 'payment_events_queue.dead',
                },
            });
            await this.channel.bindQueue(queue, exchange, routingKey);
            await this.channel.prefetch(10);

            await this.channel.consume(queue, async (msg) => {
                if (!msg) {
                    return;
                }

                try {
                    const raw = JSON.parse(msg.content.toString('utf8'));
                    const payload: TicketCancelledPayload = raw?.payload ?? raw;

                    if (!payload?.ticketId || !payload?.bookingId) {
                        this.logger.warn(
                            'Received ticket.cancelled event missing ticketId or bookingId; acking.',
                        );
                        this.channel?.ack(msg);
                        return;
                    }

                    const refundAmountPiasters = Number(payload.refundAmountPiasters ?? 0);
                    if (!Number.isFinite(refundAmountPiasters) || refundAmountPiasters <= 0) {
                        this.logger.log(
                            `Ticket ${payload.ticketId} cancelled with zero refund amount (${refundAmountPiasters}); skipping refund creation.`,
                        );
                        this.channel?.ack(msg);
                        return;
                    }

                    const correlationId =
                        (msg.properties.headers?.correlationId as string | undefined) ||
                        raw?.eventId ||
                        payload.bookingId;

                    await this.createRefundUseCase.execute({
                        idempotencyKey: `ticket-cancelled:${payload.ticketId}`,
                        paymentId: payload.paymentId ?? null,
                        bookingId: payload.bookingId,
                        ticketId: payload.ticketId,
                        travellerId: payload.travellerId ?? null,
                        providerIntentId: payload.providerIntentId ?? null,
                        amountPiasters: refundAmountPiasters,
                        currency: payload.currency ?? 'EGP',
                        outcomeCode: payload.outcomeCode ?? null,
                        reason: 'ticket_cancelled',
                        actorType: RefundActorType.SYSTEM,
                        actorId: 'ticket.cancelled.consumer',
                        correlationId,
                    });

                    this.channel?.ack(msg);
                } catch (err) {
                    const message = err instanceof Error ? err.message : 'Unknown error';
                    this.logger.error(`Failed processing ticket.cancelled event: ${message}`);
                    this.channel?.nack(msg, false, false);
                }
            });

            this.logger.log(
                `Subscribed to [${exchange}] with routingKey [${routingKey}] on queue [${queue}]`,
            );
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Unknown error';
            this.logger.warn(`TicketCancelledRefundConsumer failed to initialize: ${message}`);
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
}