import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import * as amqp from 'amqplib';
import { OutboxEvent, OutboxStatus } from 'libs/outbox/src';
import { CatalogOutboxProcessor } from './catalog-outbox.processor';

jest.mock('amqplib');

describe('CatalogOutboxProcessor', () => {
    let processor: CatalogOutboxProcessor;
    let dataSource: { createQueryRunner: jest.Mock };
    let queryRunner: {
        connect: jest.Mock;
        startTransaction: jest.Mock;
        commitTransaction: jest.Mock;
        rollbackTransaction: jest.Mock;
        release: jest.Mock;
        manager: {
            createQueryBuilder: jest.Mock;
            save: jest.Mock;
        };
    };
    let outboxQb: any;
    let mockChannel: {
        assertExchange: jest.Mock;
        publish: jest.Mock;
        close: jest.Mock;
    };
    let mockConnection: {
        on: jest.Mock;
        createConfirmChannel: jest.Mock;
        close: jest.Mock;
    };

    beforeEach(async () => {
        outboxQb = {
            setLock: jest.fn().mockReturnThis(),
            setOnLocked: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            limit: jest.fn().mockReturnThis(),
            getMany: jest.fn().mockResolvedValue([]),
        };

        queryRunner = {
            connect: jest.fn().mockResolvedValue(undefined),
            startTransaction: jest.fn().mockResolvedValue(undefined),
            commitTransaction: jest.fn().mockResolvedValue(undefined),
            rollbackTransaction: jest.fn().mockResolvedValue(undefined),
            release: jest.fn().mockResolvedValue(undefined),
            manager: {
                createQueryBuilder: jest.fn().mockReturnValue(outboxQb),
                save: jest.fn().mockImplementation((_entity, item) => Promise.resolve(item)),
            },
        };

        dataSource = {
            createQueryRunner: jest.fn().mockReturnValue(queryRunner),
        };

        mockChannel = {
            assertExchange: jest.fn().mockResolvedValue(undefined),
            publish: jest.fn().mockImplementation((_ex, _rk, _buf, _opts, cb) => cb(null)),
            close: jest.fn().mockResolvedValue(undefined),
        };

        mockConnection = {
            on: jest.fn(),
            createConfirmChannel: jest.fn().mockResolvedValue(mockChannel),
            close: jest.fn().mockResolvedValue(undefined),
        };

        (amqp.connect as jest.Mock).mockResolvedValue(mockConnection);

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                CatalogOutboxProcessor,
                { provide: DataSource, useValue: dataSource },
            ],
        }).compile();

        processor = module.get(CatalogOutboxProcessor);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    it('should connect to RabbitMQ, assert durable topic exchange on init, and close cleanly on destroy', async () => {
        await processor.onModuleInit();

        expect(amqp.connect).toHaveBeenCalledTimes(1);
        expect(mockConnection.createConfirmChannel).toHaveBeenCalledTimes(1);
        expect(mockChannel.assertExchange).toHaveBeenCalledWith(
            CatalogOutboxProcessor.EXCHANGE_NAME,
            'topic',
            { durable: true },
        );

        await processor.onModuleDestroy();
        expect(mockChannel.close).toHaveBeenCalledTimes(1);
        expect(mockConnection.close).toHaveBeenCalledTimes(1);
    });

    it('should skip relay when RabbitMQ connection fails', async () => {
        (amqp.connect as jest.Mock).mockRejectedValueOnce(new Error('ECONNREFUSED'));

        await processor.relayOutboxEvents();

        expect(dataSource.createQueryRunner).not.toHaveBeenCalled();
    });

    it('should prevent concurrent overlapping execution while isProcessing is true', async () => {
        let releaseGetMany!: (val: any[]) => void;
        outboxQb.getMany.mockReturnValue(
            new Promise((resolve) => {
                releaseGetMany = resolve;
            }),
        );

        const firstRun = processor.relayOutboxEvents();
        // Wait for async ensureConnected & transaction start
        await new Promise((r) => setImmediate(r));

        // Second concurrent invocation should exit immediately
        await processor.relayOutboxEvents();

        expect(dataSource.createQueryRunner).toHaveBeenCalledTimes(1);

        releaseGetMany([]);
        await firstRun;
    });

    it('should commit transaction and return early when there are no pending events', async () => {
        outboxQb.getMany.mockResolvedValue([]);

        await processor.relayOutboxEvents();

        expect(outboxQb.setLock).toHaveBeenCalledWith('pessimistic_write');
        expect(outboxQb.setOnLocked).toHaveBeenCalledWith('skip_locked');
        expect(outboxQb.where).toHaveBeenCalledWith('outbox.status = :status', {
            status: OutboxStatus.PENDING,
        });
        expect(mockChannel.publish).not.toHaveBeenCalled();
        expect(queryRunner.commitTransaction).toHaveBeenCalledTimes(1);
        expect(queryRunner.release).toHaveBeenCalledTimes(1);
    });

    it('should publish pending events to RabbitMQ and mark them as PUBLISHED', async () => {
        const event1 = {
            seq: 1,
            event_id: 'evt-1',
            event_type: 'catalog.trip.published',
            destination_exchange: '',
            routing_key: 'catalog.trip.published',
            aggregate_id: 'trip-1',
            payload: { tripId: 'trip-1' },
            headers: { correlationId: 'corr-1' },
            status: OutboxStatus.PENDING,
        };
        const event2 = {
            seq: 2,
            event_id: 'evt-2',
            event_type: 'catalog.fare.updated',
            destination_exchange: 'custom.exchange',
            routing_key: 'catalog.fare.updated',
            aggregate_id: 'fare-1',
            payload: { fareId: 'fare-1' },
            headers: {},
            status: OutboxStatus.PENDING,
        };

        outboxQb.getMany.mockResolvedValue([event1, event2]);

        await processor.relayOutboxEvents();

        expect(mockChannel.publish).toHaveBeenCalledTimes(2);
        expect(mockChannel.publish).toHaveBeenNthCalledWith(
            1,
            CatalogOutboxProcessor.EXCHANGE_NAME,
            'catalog.trip.published',
            Buffer.from(JSON.stringify({ tripId: 'trip-1' })),
            expect.objectContaining({
                persistent: true,
                messageId: 'evt-1',
                contentType: 'application/json',
                headers: expect.objectContaining({
                    correlationId: 'corr-1',
                    id: 'evt-1',
                    eventType: 'catalog.trip.published',
                    aggregateId: 'trip-1',
                }),
            }),
            expect.any(Function),
        );

        expect(mockChannel.publish).toHaveBeenNthCalledWith(
            2,
            'custom.exchange',
            'catalog.fare.updated',
            Buffer.from(JSON.stringify({ fareId: 'fare-1' })),
            expect.any(Object),
            expect.any(Function),
        );

        expect(event1.status).toBe(OutboxStatus.PUBLISHED);
        expect(event2.status).toBe(OutboxStatus.PUBLISHED);
        expect(queryRunner.manager.save).toHaveBeenCalledTimes(2);
        expect(queryRunner.commitTransaction).toHaveBeenCalledTimes(1);
        expect(queryRunner.release).toHaveBeenCalledTimes(1);
    });

    it('should increment retryCount on publish failure and mark event as DEAD at MAX_RETRIES (5)', async () => {
        mockChannel.publish.mockImplementation((_ex, _rk, _buf, _opts, cb) =>
            cb(new Error('Broker NACK')),
        );

        const retryableEvent = {
            seq: 1,
            event_id: 'evt-retry',
            event_type: 'catalog.trip.cancelled',
            destination_exchange: 'enr.events',
            routing_key: 'catalog.trip.cancelled',
            aggregate_id: 'trip-1',
            payload: {},
            headers: { retryCount: 1 },
            status: OutboxStatus.PENDING,
        };

        const exhaustedEvent = {
            seq: 2,
            event_id: 'evt-dead',
            event_type: 'catalog.trip.cancelled',
            destination_exchange: 'enr.events',
            routing_key: 'catalog.trip.cancelled',
            aggregate_id: 'trip-2',
            payload: {},
            headers: { retryCount: 4 },
            status: OutboxStatus.PENDING,
        };

        outboxQb.getMany.mockResolvedValue([retryableEvent, exhaustedEvent]);

        await processor.relayOutboxEvents();

        expect(retryableEvent.status).toBe(OutboxStatus.PENDING);
        expect(retryableEvent.headers).toEqual({
            retryCount: 2,
            lastError: 'Broker NACK',
        });

        expect(exhaustedEvent.status).toBe(OutboxStatus.DEAD);
        expect(exhaustedEvent.headers).toEqual({
            retryCount: 5,
            lastError: 'Broker NACK',
        });

        expect(queryRunner.manager.save).toHaveBeenCalledWith(OutboxEvent, retryableEvent);
        expect(queryRunner.manager.save).toHaveBeenCalledWith(OutboxEvent, exhaustedEvent);
        expect(queryRunner.commitTransaction).toHaveBeenCalledTimes(1);
    });

    it('should rollback transaction and release queryRunner when an unexpected DB error occurs', async () => {
        outboxQb.getMany.mockRejectedValue(new Error('DB deadlock'));

        await processor.relayOutboxEvents();

        expect(queryRunner.rollbackTransaction).toHaveBeenCalledTimes(1);
        expect(queryRunner.commitTransaction).not.toHaveBeenCalled();
        expect(queryRunner.release).toHaveBeenCalledTimes(1);
    });
});