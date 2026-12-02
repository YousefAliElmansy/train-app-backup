import { ConfigService } from '@nestjs/config';
import * as amqp from 'amqplib';
import { CreateRefundUseCase } from '../use-cases/create-refund.use-case';
import { RefundActorType } from '../entities/refund-audit-log.entity';
import {
    TicketCancelledPayload,
    TicketCancelledRefundConsumer,
} from './ticket-cancelled-refund.consumer';

jest.mock('amqplib', () => ({
    connect: jest.fn(),
}));

describe('TicketCancelledRefundConsumer', () => {
    let consumer: TicketCancelledRefundConsumer;
    let configServiceMock: { get: jest.Mock };
    let createRefundUseCaseMock: { execute: jest.Mock };
    let channelMock: {
        assertExchange: jest.Mock;
        assertQueue: jest.Mock;
        bindQueue: jest.Mock;
        prefetch: jest.Mock;
        consume: jest.Mock;
        ack: jest.Mock;
        nack: jest.Mock;
        close: jest.Mock;
    };
    let connectionMock: {
        on: jest.Mock;
        createChannel: jest.Mock;
        close: jest.Mock;
    };
    let consumeCallback: ((msg: amqp.ConsumeMessage | null) => Promise<void>) | null;

    const createMessage = (
        body: unknown,
        headers: Record<string, unknown> = {},
    ): amqp.ConsumeMessage =>
        ({
            content: Buffer.from(JSON.stringify(body), 'utf8'),
            properties: { headers },
        }) as unknown as amqp.ConsumeMessage;

    beforeEach(() => {
        jest.clearAllMocks();
        consumeCallback = null;

        channelMock = {
            assertExchange: jest.fn().mockResolvedValue({}),
            assertQueue: jest.fn().mockResolvedValue({}),
            bindQueue: jest.fn().mockResolvedValue({}),
            prefetch: jest.fn().mockResolvedValue(undefined),
            consume: jest.fn().mockImplementation(async (_q, cb) => {
                consumeCallback = cb;
                return { consumerTag: 'ctag-1' };
            }),
            ack: jest.fn(),
            nack: jest.fn(),
            close: jest.fn().mockResolvedValue(undefined),
        };

        connectionMock = {
            on: jest.fn(),
            createChannel: jest.fn().mockResolvedValue(channelMock),
            close: jest.fn().mockResolvedValue(undefined),
        };

        (amqp.connect as jest.Mock).mockResolvedValue(connectionMock);

        configServiceMock = {
            get: jest.fn((key: string, defaultVal?: unknown) => {
                if (key === 'payment.refundConsumer.enabled') return 'true';
                if (key === 'payment.rabbitmq.url') return 'amqp://rmq-consumer:5672';
                return defaultVal;
            }),
        };

        createRefundUseCaseMock = {
            execute: jest.fn().mockResolvedValue({ id: 'ref-created' }),
        };

        consumer = new TicketCancelledRefundConsumer(
            configServiceMock as unknown as ConfigService,
            createRefundUseCaseMock as unknown as CreateRefundUseCase,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('onModuleInit & onModuleDestroy', () => {
        it('should skip RabbitMQ setup when disabled via config', async () => {
            configServiceMock.get.mockImplementation((key: string, defaultVal?: unknown) => {
                if (key === 'payment.refundConsumer.enabled') return 'false';
                return defaultVal;
            });

            await consumer.onModuleInit();

            expect(amqp.connect).not.toHaveBeenCalled();
            expect(channelMock.consume).not.toHaveBeenCalled();
        });

        it('should set up exchanges, DLQ, queue bindings, prefetch, and consume ticket.cancelled', async () => {
            await consumer.onModuleInit();

            expect(amqp.connect).toHaveBeenCalledWith('amqp://rmq-consumer:5672');
            expect(channelMock.assertExchange).toHaveBeenCalledWith('enr.events', 'topic', {
                durable: true,
            });
            expect(channelMock.assertExchange).toHaveBeenCalledWith('enr.events.dlx', 'direct', {
                durable: true,
            });
            expect(channelMock.assertQueue).toHaveBeenCalledWith('payment_events_queue.dlq', {
                durable: true,
            });
            expect(channelMock.bindQueue).toHaveBeenCalledWith(
                'payment_events_queue.dlq',
                'enr.events.dlx',
                'payment_events_queue.dead',
            );
            expect(channelMock.assertQueue).toHaveBeenCalledWith('payment_events_queue', {
                durable: true,
                arguments: {
                    'x-dead-letter-exchange': 'enr.events.dlx',
                    'x-dead-letter-routing-key': 'payment_events_queue.dead',
                },
            });
            expect(channelMock.bindQueue).toHaveBeenCalledWith(
                'payment_events_queue',
                'enr.events',
                'ticket.cancelled',
            );
            expect(channelMock.prefetch).toHaveBeenCalledWith(10);
            expect(channelMock.consume).toHaveBeenCalledWith(
                'payment_events_queue',
                expect.any(Function),
            );

            await consumer.onModuleDestroy();
            expect(channelMock.close).toHaveBeenCalledTimes(1);
            expect(connectionMock.close).toHaveBeenCalledTimes(1);
        });

        it('should catch initialization errors gracefully without throwing', async () => {
            (amqp.connect as jest.Mock).mockRejectedValueOnce(new Error('broker unreachable'));

            await expect(consumer.onModuleInit()).resolves.toBeUndefined();
        });

        it('should ignore errors thrown during onModuleDestroy', async () => {
            await consumer.onModuleInit();
            connectionMock.close.mockRejectedValueOnce(new Error('close failed'));

            await expect(consumer.onModuleDestroy()).resolves.toBeUndefined();
        });
    });

    describe('message handling', () => {
        beforeEach(async () => {
            await consumer.onModuleInit();
        });

        it('should handle null message safely', async () => {
            await expect(consumeCallback!(null)).resolves.toBeUndefined();
            expect(createRefundUseCaseMock.execute).not.toHaveBeenCalled();
            expect(channelMock.ack).not.toHaveBeenCalled();
        });

        it('should ack and skip when ticketId or bookingId is missing', async () => {
            await consumeCallback!(createMessage({ payload: { ticketId: 'tkt-1' } }));

            expect(createRefundUseCaseMock.execute).not.toHaveBeenCalled();
            expect(channelMock.ack).toHaveBeenCalledTimes(1);
        });

        it('should ack and skip when refundAmountPiasters is zero or negative', async () => {
            const payload: TicketCancelledPayload = {
                ticketId: 'tkt-zero',
                bookingId: 'bkg-zero',
                refundAmountPiasters: 0,
            };

            await consumeCallback!(createMessage({ payload }));

            expect(createRefundUseCaseMock.execute).not.toHaveBeenCalled();
            expect(channelMock.ack).toHaveBeenCalledTimes(1);
        });

        it('should create refund with wrapped payload, correlationId from headers, and ack message', async () => {
            const payload: TicketCancelledPayload = {
                ticketId: 'tkt-200',
                bookingId: 'bkg-200',
                travellerId: 'trv-200',
                paymentId: 'pay-200',
                providerIntentId: 'pi_200',
                refundAmountPiasters: 7500,
                currency: 'EGP',
                outcomeCode: 'FULL_REFUND',
            };

            await consumeCallback!(
                createMessage(
                    { eventId: 'evt-fallback', payload },
                    { correlationId: 'corr-header-200' },
                ),
            );

            expect(createRefundUseCaseMock.execute).toHaveBeenCalledWith({
                idempotencyKey: 'ticket-cancelled:tkt-200',
                paymentId: 'pay-200',
                bookingId: 'bkg-200',
                ticketId: 'tkt-200',
                travellerId: 'trv-200',
                providerIntentId: 'pi_200',
                amountPiasters: 7500,
                currency: 'EGP',
                outcomeCode: 'FULL_REFUND',
                reason: 'ticket_cancelled',
                actorType: RefundActorType.SYSTEM,
                actorId: 'ticket.cancelled.consumer',
                correlationId: 'corr-header-200',
            });
            expect(channelMock.ack).toHaveBeenCalledTimes(1);
        });

        it('should fall back to raw eventId or bookingId for correlationId and support direct payload', async () => {
            await consumeCallback!(
                createMessage({
                    eventId: 'evt-900',
                    ticketId: 'tkt-900',
                    bookingId: 'bkg-900',
                    refundAmountPiasters: 3000,
                }),
            );

            expect(createRefundUseCaseMock.execute).toHaveBeenCalledWith(
                expect.objectContaining({
                    idempotencyKey: 'ticket-cancelled:tkt-900',
                    paymentId: null,
                    travellerId: null,
                    providerIntentId: null,
                    amountPiasters: 3000,
                    currency: 'EGP',
                    outcomeCode: null,
                    correlationId: 'evt-900',
                }),
            );
            expect(channelMock.ack).toHaveBeenCalledTimes(1);
        });

        it('should nack without requeue when JSON parsing or createRefundUseCase throws', async () => {
            createRefundUseCaseMock.execute.mockRejectedValueOnce(new Error('DB error'));
            const msg = createMessage({
                payload: {
                    ticketId: 'tkt-err',
                    bookingId: 'bkg-err',
                    refundAmountPiasters: 4000,
                },
            });

            await consumeCallback!(msg);

            expect(channelMock.nack).toHaveBeenCalledWith(msg, false, false);
            expect(channelMock.ack).not.toHaveBeenCalled();
        });
    });
});