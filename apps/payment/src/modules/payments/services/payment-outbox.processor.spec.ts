import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import * as amqp from 'amqplib';
import { OutboxEvent, OutboxStatus } from 'libs/outbox/src';
import { PaymentOutboxProcessor } from './payment-outbox.processor';

jest.mock('amqplib', () => ({
    connect: jest.fn(),
}));

describe('PaymentOutboxProcessor', () => {
    let processor: PaymentOutboxProcessor;
    let dataSourceMock: { transaction: jest.Mock };
    let configServiceMock: { get: jest.Mock };
    let emMock: {
        query: jest.Mock;
        createQueryBuilder: jest.Mock;
    };
    let selectQbMock: {
        setLock: jest.Mock;
        setOnLocked: jest.Mock;
        where: jest.Mock;
        orderBy: jest.Mock;
        limit: jest.Mock;
        getMany: jest.Mock;
    };
    let updateQbMock: {
        update: jest.Mock;
        set: jest.Mock;
        where: jest.Mock;
        execute: jest.Mock;
    };
    let channelMock: {
        assertExchange: jest.Mock;
        publish: jest.Mock;
        waitForConfirms: jest.Mock;
        close: jest.Mock;
    };
    let connectionMock: {
        on: jest.Mock;
        createConfirmChannel: jest.Mock;
        close: jest.Mock;
    };

    const createEvent = (overrides: Partial<OutboxEvent> = {}): OutboxEvent =>
        ({
            event_id: 'evt-1',
            event_type: 'payment.captured',
            event_version: 1,
            aggregate_type: 'Payment',
            aggregate_id: 'pay-1',
            routing_key: 'payment.payment.captured',
            destination_exchange: 'enr.events',
            occurred_at: new Date('2026-12-02T23:00:00.000Z'),
            payload: { paymentId: 'pay-1' },
            headers: { correlation_id: 'corr-1' },
            status: OutboxStatus.PENDING,
            ...overrides,
        }) as OutboxEvent;

    beforeEach(() => {
        jest.clearAllMocks();

        channelMock = {
            assertExchange: jest.fn().mockResolvedValue({}),
            publish: jest.fn().mockReturnValue(true),
            waitForConfirms: jest.fn().mockResolvedValue(undefined),
            close: jest.fn().mockResolvedValue(undefined),
        };

        connectionMock = {
            on: jest.fn(),
            createConfirmChannel: jest.fn().mockResolvedValue(channelMock),
            close: jest.fn().mockResolvedValue(undefined),
        };

        (amqp.connect as jest.Mock).mockResolvedValue(connectionMock);

        selectQbMock = {
            setLock: jest.fn().mockReturnThis(),
            setOnLocked: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            limit: jest.fn().mockReturnThis(),
            getMany: jest.fn().mockResolvedValue([]),
        };

        updateQbMock = {
            update: jest.fn().mockReturnThis(),
            set: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            execute: jest.fn().mockResolvedValue({ affected: 1 }),
        };

        emMock = {
            query: jest.fn().mockResolvedValue(undefined),
            createQueryBuilder: jest.fn((entity?: unknown) =>
                entity === OutboxEvent ? selectQbMock : updateQbMock,
            ),
        };

        dataSourceMock = {
            transaction: jest.fn().mockImplementation(async (cb: (em: typeof emMock) => Promise<any>) =>
                cb(emMock),
            ),
        };

        configServiceMock = {
            get: jest.fn((key: string) => {
                if (key === 'payment.rabbitmq.url') return 'amqp://test-rmq:5672';
                return undefined;
            }),
        };

        processor = new PaymentOutboxProcessor(
            dataSourceMock as unknown as DataSource,
            configServiceMock as unknown as ConfigService,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('onModuleInit & onModuleDestroy', () => {
        it('should connect to RabbitMQ, assert enr.events topic exchange, and close cleanly on destroy', async () => {
            await processor.onModuleInit();

            expect(amqp.connect).toHaveBeenCalledWith('amqp://test-rmq:5672');
            expect(connectionMock.createConfirmChannel).toHaveBeenCalledTimes(1);
            expect(channelMock.assertExchange).toHaveBeenCalledWith('enr.events', 'topic', {
                durable: true,
            });

            await processor.onModuleDestroy();
            expect(channelMock.close).toHaveBeenCalledTimes(1);
            expect(connectionMock.close).toHaveBeenCalledTimes(1);
        });

        it('should ignore errors thrown during onModuleDestroy', async () => {
            await processor.onModuleInit();
            channelMock.close.mockRejectedValueOnce(new Error('already closed'));

            await expect(processor.onModuleDestroy()).resolves.toBeUndefined();
        });
    });

    describe('processPendingEvents', () => {
        it('should skip execution when already processing', async () => {
            selectQbMock.getMany.mockImplementationOnce(
                () => new Promise((resolve) => setTimeout(() => resolve([]), 20)),
            );

            const first = processor.processPendingEvents();
            const second = processor.processPendingEvents();

            await Promise.all([first, second]);
            expect(dataSourceMock.transaction).toHaveBeenCalledTimes(1);
        });

        it('should do nothing when there are no pending outbox events', async () => {
            selectQbMock.getMany.mockResolvedValueOnce([]);

            await processor.processPendingEvents();

            expect(emMock.query).toHaveBeenCalledWith(`SET LOCAL statement_timeout = '15000'`);
            expect(channelMock.publish).not.toHaveBeenCalled();
            expect(updateQbMock.execute).not.toHaveBeenCalled();
        });

        it('should publish pending events, wait for confirms, and mark them PUBLISHED', async () => {
            const ev1 = createEvent({
                event_id: 'evt-1',
                destination_exchange: '',
                headers: {
                    trace_id: 'tr-2',
                    correlationId: ''
                },
            });
            const ev2 = createEvent({
                event_id: 'evt-2',
                event_type: 'payment.cancelled',
                aggregate_id: 'pay-2',
                routing_key: 'payment.payment.cancelled',
                destination_exchange: 'custom.exchange',
                headers: {
                    trace_id: 'tr-2',
                    correlationId: ''
                },
            });
            selectQbMock.getMany.mockResolvedValueOnce([ev1, ev2]);

            await processor.processPendingEvents();

            expect(selectQbMock.setLock).toHaveBeenCalledWith('pessimistic_write');
            expect(selectQbMock.setOnLocked).toHaveBeenCalledWith('skip_locked');
            expect(selectQbMock.where).toHaveBeenCalledWith('e.status = :status', {
                status: OutboxStatus.PENDING,
            });
            expect(selectQbMock.orderBy).toHaveBeenCalledWith('e.seq', 'ASC');
            expect(selectQbMock.limit).toHaveBeenCalledWith(50);

            expect(channelMock.publish).toHaveBeenCalledTimes(2);
            expect(channelMock.publish).toHaveBeenNthCalledWith(
                1,
                'enr.events',
                'payment.payment.captured',
                expect.any(Buffer),
                {
                    persistent: true,
                    contentType: 'application/json',
                    messageId: 'evt-1',
                    type: 'payment.captured',
                    headers: {
                        event_id: 'evt-1',
                        event_type: 'payment.captured',
                    },
                },
            );

            const publishedBody1 = JSON.parse(
                (channelMock.publish.mock.calls[0][2] as Buffer).toString('utf8'),
            );
            expect(publishedBody1).toMatchObject({
                eventId: 'evt-1',
                eventType: 'payment.captured',
                eventVersion: 1,
                aggregateType: 'Payment',
                aggregateId: 'pay-1',
                payload: { paymentId: 'pay-1' },
            });

            expect(channelMock.publish).toHaveBeenNthCalledWith(
                2,
                'custom.exchange',
                'payment.payment.cancelled',
                expect.any(Buffer),
                expect.objectContaining({
                    messageId: 'evt-2',
                    headers: {
                        trace_id: 'tr-2',
                        event_id: 'evt-2',
                        event_type: 'payment.cancelled',
                    },
                }),
            );

            expect(channelMock.waitForConfirms).toHaveBeenCalledTimes(1);
            expect(updateQbMock.update).toHaveBeenCalledWith(OutboxEvent);
            expect(updateQbMock.set).toHaveBeenCalledWith({ status: OutboxStatus.PUBLISHED });
            expect(updateQbMock.where).toHaveBeenCalledWith('event_id IN (:...ids)', {
                ids: ['evt-1', 'evt-2'],
            });
            expect(updateQbMock.execute).toHaveBeenCalledTimes(1);
        });

        it('should reset channel and release processing lock when publish or waitForConfirms fails', async () => {
            await processor.onModuleInit();
            selectQbMock.getMany.mockResolvedValueOnce([createEvent()]);
            channelMock.waitForConfirms.mockRejectedValueOnce(new Error('broker nack'));

            await expect(processor.processPendingEvents()).resolves.toBeUndefined();

            // Next call should reconnect because channel was reset to null on error
            selectQbMock.getMany.mockResolvedValueOnce([]);
            await processor.processPendingEvents();
            expect(amqp.connect).toHaveBeenCalledTimes(2);
        });
    });
});