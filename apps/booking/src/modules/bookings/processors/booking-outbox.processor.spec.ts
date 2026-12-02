import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import * as amqp from 'amqplib';
import { OutboxEvent, OutboxStatus } from 'libs/outbox/src';
import { BookingOutboxProcessor } from './booking-outbox.processor';

jest.mock('amqplib', () => ({
    connect: jest.fn(),
}));

describe('BookingOutboxProcessor', () => {
    let processor: BookingOutboxProcessor;
    let dataSourceMock: { transaction: jest.Mock };
    let entityManagerMock: { createQueryBuilder: jest.Mock };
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
    let configServiceMock: { get: jest.Mock };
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

    const buildOutboxEvent = (overrides: Partial<OutboxEvent> = {}): OutboxEvent =>
        ({
            seq: 1,
            event_id: 'evt-1',
            event_type: 'booking.confirmed',
            event_version: 1,
            destination_exchange: 'enr.events',
            routing_key: 'booking.confirmed',
            aggregate_type: 'booking',
            aggregate_id: 'booking-1',
            occurred_at: new Date('2026-12-02T14:00:00.000Z'),
            payload: { bookingId: 'booking-1' },
            headers: { correlationId: 'corr-1' },
            status: OutboxStatus.PENDING,
            ...overrides,
        }) as unknown as OutboxEvent;

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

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

        entityManagerMock = {
            createQueryBuilder: jest.fn((entity?: any) =>
                entity ? selectQbMock : updateQbMock,
            ),
        };

        dataSourceMock = {
            transaction: jest.fn().mockImplementation(async (arg1: any, arg2?: any) => {
                const cb = typeof arg1 === 'function' ? arg1 : arg2;
                return cb(entityManagerMock as unknown as EntityManager);
            }),
        };

        configServiceMock = {
            get: jest.fn((key: string) => {
                if (key === 'booking.rabbitmq.url') return 'amqp://localhost:5672';
                return undefined;
            }),
        };

        processor = new BookingOutboxProcessor(
            dataSourceMock as unknown as DataSource,
            configServiceMock as unknown as ConfigService,
        );
    });

    afterEach(() => {
        jest.clearAllMocks();
        jest.restoreAllMocks();
    });

    describe('onModuleInit & onModuleDestroy', () => {
        it('should connect to RabbitMQ, create confirm channel, and assert durable topic exchange on init', async () => {
            await processor.onModuleInit();

            expect(amqp.connect).toHaveBeenCalledWith('amqp://localhost:5672');
            expect(connectionMock.createConfirmChannel).toHaveBeenCalledTimes(1);
            expect(channelMock.assertExchange).toHaveBeenCalledWith('enr.events', 'topic', {
                durable: true,
            });
        });

        it('should close channel and connection cleanly on module destroy', async () => {
            await processor.onModuleInit();
            await processor.onModuleDestroy();

            expect(channelMock.close).toHaveBeenCalledTimes(1);
            expect(connectionMock.close).toHaveBeenCalledTimes(1);
        });
    });

    describe('processPendingEvents', () => {
        it('should do nothing when there are no PENDING outbox events', async () => {
            selectQbMock.getMany.mockResolvedValueOnce([]);

            await processor.processPendingEvents();

            expect(selectQbMock.setLock).toHaveBeenCalledWith('pessimistic_write');
            expect(selectQbMock.setOnLocked).toHaveBeenCalledWith('skip_locked');
            expect(selectQbMock.where).toHaveBeenCalledWith('e.status = :status', {
                status: OutboxStatus.PENDING,
            });
            expect(selectQbMock.orderBy).toHaveBeenCalledWith('e.seq', 'ASC');
            expect(selectQbMock.limit).toHaveBeenCalledWith(50);
            expect(channelMock.publish).not.toHaveBeenCalled();
            expect(updateQbMock.execute).not.toHaveBeenCalled();
        });

        it('should publish pending events, wait for confirms, mark them PUBLISHED, and log count', async () => {
            const logSpy = jest.spyOn(Logger.prototype, 'log');
            const ev1 = buildOutboxEvent({ event_id: 'evt-1', routing_key: 'booking.confirmed' });
            const ev2 = buildOutboxEvent({
                event_id: 'evt-2',
                event_type: 'booking.cancelled',
                routing_key: 'booking.cancelled',
                destination_exchange: '',
                headers: undefined,
            });
            selectQbMock.getMany.mockResolvedValueOnce([ev1, ev2]);

            await processor.processPendingEvents();

            expect(channelMock.publish).toHaveBeenCalledTimes(2);
            expect(channelMock.publish).toHaveBeenNthCalledWith(
                1,
                'enr.events',
                'booking.confirmed',
                expect.any(Buffer),
                expect.objectContaining({
                    persistent: true,
                    contentType: 'application/json',
                    messageId: 'evt-1',
                    type: 'booking.confirmed',
                    headers: expect.objectContaining({
                        correlationId: 'corr-1',
                        event_id: 'evt-1',
                        event_type: 'booking.confirmed',
                    }),
                }),
            );
            expect(channelMock.publish).toHaveBeenNthCalledWith(
                2,
                'enr.events',
                'booking.cancelled',
                expect.any(Buffer),
                expect.objectContaining({
                    messageId: 'evt-2',
                    headers: {
                        event_id: 'evt-2',
                        event_type: 'booking.cancelled',
                    },
                }),
            );

            expect(channelMock.waitForConfirms).toHaveBeenCalledTimes(1);
            expect(updateQbMock.set).toHaveBeenCalledWith({ status: OutboxStatus.PUBLISHED });
            expect(updateQbMock.where).toHaveBeenCalledWith('event_id IN (:...ids)', {
                ids: ['evt-1', 'evt-2'],
            });
            expect(updateQbMock.execute).toHaveBeenCalledTimes(1);
            expect(logSpy).toHaveBeenCalledWith(
                'Published 2 booking outbox event(s) to [enr.events]',
            );
        });

        it('should reset channel, log error, and release isProcessing lock when publishing or confirm fails', async () => {
            const errorSpy = jest.spyOn(Logger.prototype, 'error');
            selectQbMock.getMany.mockResolvedValueOnce([buildOutboxEvent({ event_id: 'evt-err' })]);
            channelMock.waitForConfirms.mockRejectedValueOnce(new Error('Broker nack'));

            await processor.processPendingEvents();

            expect(errorSpy).toHaveBeenCalledWith(
                'BookingOutboxProcessor cycle failed: Broker nack',
            );
            expect(updateQbMock.execute).not.toHaveBeenCalled();

            // Next cycle should still run (isProcessing reset to false) and reconnect channel
            selectQbMock.getMany.mockResolvedValueOnce([]);
            await processor.processPendingEvents();
            expect(amqp.connect).toHaveBeenCalledTimes(2);
        });

        it('should skip overlapping calls while a cycle is already in progress', async () => {
            let resolveEvents!: (events: OutboxEvent[]) => void;
            selectQbMock.getMany.mockReturnValueOnce(
                new Promise<OutboxEvent[]>((resolve) => {
                    resolveEvents = resolve;
                }),
            );

            const run1 = processor.processPendingEvents();
            const run2 = processor.processPendingEvents();

            expect(dataSourceMock.transaction).toHaveBeenCalledTimes(1);

            resolveEvents([]);
            await Promise.all([run1, run2]);
        });
    });
});