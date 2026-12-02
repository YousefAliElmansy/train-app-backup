import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import * as amqp from 'amqplib';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { PaymentCaptureHandler } from '../handlers/payment-capture.handler';
import { PaymentFailureAndRefundHandler } from '../handlers/payment-failure-refund.handler';
import { PaymentEventsConsumer } from './payment-events.consumer';

jest.mock('amqplib', () => ({
    connect: jest.fn(),
}));

describe('PaymentEventsConsumer', () => {
    let consumer: PaymentEventsConsumer;
    let bookingRepoMock: { findOne: jest.Mock };
    let dataSourceMock: {
        getRepository: jest.Mock;
        query: jest.Mock;
    };
    let configServiceMock: { get: jest.Mock };
    let captureHandlerMock: { handle: jest.Mock };
    let failureRefundHandlerMock: {
        handlePaymentFailed: jest.Mock;
        handlePaymentCancelled: jest.Mock;
        handleRefundCompleted: jest.Mock;
        handleRefundFailed: jest.Mock;
    };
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
        createChannel: jest.Mock;
        close: jest.Mock;
    };

    const validUuid = '550e8400-e29b-41d4-a716-446655440000';
    const bookingId = '11111111-2222-4333-8444-555555555555';

    const buildBooking = (overrides: Partial<Booking> = {}): Booking =>
        ({
            id: bookingId,
            status: BookingStatus.AWAITING_PAYMENT,
            ...overrides,
        }) as Booking;

    const buildMessage = (
        routingKey: string,
        bodyObj: Record<string, any>,
        messageId?: string,
    ): amqp.ConsumeMessage =>
        ({
            fields: { routingKey },
            properties: { messageId },
            content: Buffer.from(JSON.stringify(bodyObj), 'utf8'),
        }) as unknown as amqp.ConsumeMessage;

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

        bookingRepoMock = {
            findOne: jest.fn().mockResolvedValue(buildBooking()),
        };

        dataSourceMock = {
            getRepository: jest.fn().mockReturnValue(bookingRepoMock),
            query: jest.fn().mockResolvedValue([]),
        };

        configServiceMock = {
            get: jest.fn((key: string) => {
                if (key === 'booking.rabbitmq.url') return 'amqp://localhost:5672';
                return undefined;
            }),
        };

        captureHandlerMock = {
            handle: jest.fn().mockResolvedValue(undefined),
        };

        failureRefundHandlerMock = {
            handlePaymentFailed: jest.fn().mockResolvedValue(undefined),
            handlePaymentCancelled: jest.fn().mockResolvedValue(undefined),
            handleRefundCompleted: jest.fn().mockResolvedValue(undefined),
            handleRefundFailed: jest.fn().mockResolvedValue(undefined),
        };

        channelMock = {
            assertExchange: jest.fn().mockResolvedValue({}),
            assertQueue: jest.fn().mockResolvedValue({}),
            bindQueue: jest.fn().mockResolvedValue({}),
            prefetch: jest.fn().mockResolvedValue({}),
            consume: jest.fn().mockResolvedValue({}),
            ack: jest.fn(),
            nack: jest.fn(),
            close: jest.fn().mockResolvedValue(undefined),
        };

        connectionMock = {
            createChannel: jest.fn().mockResolvedValue(channelMock),
            close: jest.fn().mockResolvedValue(undefined),
        };

        (amqp.connect as jest.Mock).mockResolvedValue(connectionMock);

        consumer = new PaymentEventsConsumer(
            dataSourceMock as unknown as DataSource,
            configServiceMock as unknown as ConfigService,
            captureHandlerMock as unknown as PaymentCaptureHandler,
            failureRefundHandlerMock as unknown as PaymentFailureAndRefundHandler,
        );
    });

    afterEach(() => {
        jest.clearAllMocks();
        jest.restoreAllMocks();
    });

    describe('onModuleInit & onModuleDestroy', () => {
        it('should set up exchanges, queues, DLQ bindings, prefetch, consumer callback, and log listener', async () => {
            const logSpy = jest.spyOn(Logger.prototype, 'log');

            await consumer.onModuleInit();

            expect(amqp.connect).toHaveBeenCalledWith('amqp://localhost:5672');
            expect(connectionMock.createChannel).toHaveBeenCalledTimes(1);
            expect(channelMock.assertExchange).toHaveBeenCalledWith('enr.events', 'topic', {
                durable: true,
            });
            expect(channelMock.assertExchange).toHaveBeenCalledWith('enr.events.dlx', 'direct', {
                durable: true,
            });
            expect(channelMock.assertQueue).toHaveBeenCalledWith('booking_events_queue.dlq', {
                durable: true,
            });
            expect(channelMock.bindQueue).toHaveBeenCalledWith(
                'booking_events_queue.dlq',
                'enr.events.dlx',
                'booking_events_queue.dead',
            );
            expect(channelMock.assertQueue).toHaveBeenCalledWith('booking_events_queue', {
                durable: true,
                arguments: {
                    'x-dead-letter-exchange': 'enr.events.dlx',
                    'x-dead-letter-routing-key': 'booking_events_queue.dead',
                },
            });
            expect(channelMock.bindQueue).toHaveBeenCalledWith(
                'booking_events_queue',
                'enr.events',
                'payment.payment.captured',
            );
            expect(channelMock.bindQueue).toHaveBeenCalledWith(
                'booking_events_queue',
                'enr.events',
                'payment.refund.failed',
            );
            expect(channelMock.prefetch).toHaveBeenCalledWith(10);
            expect(channelMock.consume).toHaveBeenCalledWith(
                'booking_events_queue',
                expect.any(Function),
            );
            expect(logSpy).toHaveBeenCalledWith(
                'Listening on [booking_events_queue] (DLQ: [booking_events_queue.dlq])',
            );

            await consumer.onModuleDestroy();
            expect(channelMock.close).toHaveBeenCalledTimes(1);
            expect(connectionMock.close).toHaveBeenCalledTimes(1);
        });

        it('should catch and log initialization errors without throwing', async () => {
            const errorSpy = jest.spyOn(Logger.prototype, 'error');
            (amqp.connect as jest.Mock).mockRejectedValueOnce(new Error('AMQP unreachable'));

            await expect(consumer.onModuleInit()).resolves.toBeUndefined();
            expect(errorSpy).toHaveBeenCalledWith(
                'Failed to initialize PaymentEventsConsumer: AMQP unreachable',
            );
        });
    });

    describe('consumed message handling', () => {
        let onMessage: (msg: amqp.ConsumeMessage | null) => Promise<void>;

        beforeEach(async () => {
            channelMock.consume.mockImplementationOnce(async (_queue, cb) => {
                onMessage = cb;
            });
            await consumer.onModuleInit();
        });

        it('should ignore null messages safely', async () => {
            await expect(onMessage(null)).resolves.toBeUndefined();
            expect(channelMock.ack).not.toHaveBeenCalled();
            expect(channelMock.nack).not.toHaveBeenCalled();
        });

        it('should skip and ack messages missing bookingId', async () => {
            const warnSpy = jest.spyOn(Logger.prototype, 'warn');
            const msg = buildMessage('payment.payment.captured', {
                eventId: validUuid,
                payload: { paymentId: 'pay-1' },
            });

            await onMessage(msg);

            expect(warnSpy).toHaveBeenCalledWith(
                'Received [payment.payment.captured] without bookingId; acking and skipping',
            );
            expect(captureHandlerMock.handle).not.toHaveBeenCalled();
            expect(channelMock.ack).toHaveBeenCalledWith(msg);
        });

        it('should skip duplicate UUID events already present in processed_events and ack', async () => {
            dataSourceMock.query.mockResolvedValueOnce([{ event_id: validUuid }]);
            const msg = buildMessage('payment.payment.captured', {
                eventId: validUuid,
                payload: { bookingId },
            });

            await onMessage(msg);

            expect(dataSourceMock.query).toHaveBeenCalledWith(
                expect.stringContaining('SELECT event_id FROM processed_events'),
                [validUuid, 'PaymentEventsConsumer'],
            );
            expect(bookingRepoMock.findOne).not.toHaveBeenCalled();
            expect(captureHandlerMock.handle).not.toHaveBeenCalled();
            expect(channelMock.ack).toHaveBeenCalledWith(msg);
        });

        it('should warn and ack when booking is not found in database', async () => {
            const warnSpy = jest.spyOn(Logger.prototype, 'warn');
            bookingRepoMock.findOne.mockResolvedValueOnce(null);
            const msg = buildMessage('payment.payment.failed', {
                eventId: validUuid,
                payload: { bookingId, reason: 'DECLINED' },
            });

            await onMessage(msg);

            expect(warnSpy).toHaveBeenCalledWith(
                `Booking [${bookingId}] not found for event [payment.payment.failed]`,
            );
            expect(failureRefundHandlerMock.handlePaymentFailed).not.toHaveBeenCalled();
            expect(channelMock.ack).toHaveBeenCalledWith(msg);
        });

        it('should route each payment/refund routing key to the matching handler and mark UUID event processed', async () => {
            const booking = buildBooking();
            const cases: Array<{
                routingKey: string;
                payload: Record<string, any>;
                assertFn: () => void;
            }> = [
                    {
                        routingKey: 'payment.payment.captured',
                        payload: { bookingId, paymentId: 'pay-1' },
                        assertFn: () =>
                            expect(captureHandlerMock.handle).toHaveBeenCalledWith(booking, {
                                bookingId,
                                paymentId: 'pay-1',
                            }),
                    },
                    {
                        routingKey: 'payment.payment.failed',
                        payload: { bookingId, reason: 'INSUFFICIENT_FUNDS' },
                        assertFn: () =>
                            expect(failureRefundHandlerMock.handlePaymentFailed).toHaveBeenCalledWith(
                                booking,
                                { bookingId, reason: 'INSUFFICIENT_FUNDS' },
                            ),
                    },
                    {
                        routingKey: 'payment.payment.cancelled',
                        payload: { bookingId },
                        assertFn: () =>
                            expect(failureRefundHandlerMock.handlePaymentCancelled).toHaveBeenCalledWith(
                                booking,
                            ),
                    },
                    {
                        routingKey: 'payment.refund.completed',
                        payload: { bookingId, amountPiasters: 12840 },
                        assertFn: () =>
                            expect(failureRefundHandlerMock.handleRefundCompleted).toHaveBeenCalledWith(
                                booking,
                                { bookingId, amountPiasters: 12840 },
                            ),
                    },
                    {
                        routingKey: 'payment.refund.failed',
                        payload: { bookingId, failureReason: 'PROVIDER_ERROR' },
                        assertFn: () =>
                            expect(failureRefundHandlerMock.handleRefundFailed).toHaveBeenCalledWith(
                                booking,
                                { bookingId, failureReason: 'PROVIDER_ERROR' },
                            ),
                    },
                ];

            for (const c of cases) {
                dataSourceMock.query.mockReset();
                dataSourceMock.query
                    .mockResolvedValueOnce([]) // isAlreadyProcessed
                    .mockResolvedValueOnce([]); // markProcessed

                const msg = buildMessage(
                    c.routingKey,
                    { payload: c.payload },
                    validUuid,
                );
                await onMessage(msg);

                c.assertFn();
                expect(dataSourceMock.query).toHaveBeenLastCalledWith(
                    expect.stringContaining('INSERT INTO processed_events'),
                    [validUuid, 'PaymentEventsConsumer'],
                );
                expect(channelMock.ack).toHaveBeenCalledWith(msg);
            }
        });

        it('should not query processed_events when eventId is non-UUID, and should nack to DLQ on handler error', async () => {
            const errorSpy = jest.spyOn(Logger.prototype, 'error');
            captureHandlerMock.handle.mockRejectedValueOnce(new Error('Capture explosion'));

            const msg = buildMessage('payment.payment.captured', {
                eventId: 'evt_test_non_uuid_001',
                payload: { bookingId },
            });

            await onMessage(msg);

            expect(dataSourceMock.query).not.toHaveBeenCalled();
            expect(errorSpy).toHaveBeenCalledWith(
                'Failed handling payment event [payment.payment.captured]; sending to DLQ: Capture explosion',
            );
            expect(channelMock.nack).toHaveBeenCalledWith(msg, false, false);
            expect(channelMock.ack).not.toHaveBeenCalled();
        });
    });
});