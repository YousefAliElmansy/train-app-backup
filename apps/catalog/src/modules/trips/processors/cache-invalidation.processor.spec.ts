import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import * as amqp from 'amqplib';
import { CacheInvalidationProcessor } from './cache-invalidation.processor';
import { TripsCacheService } from '../trips-cache.service';

jest.mock('amqplib');

describe('CacheInvalidationProcessor', () => {
    let processor: CacheInvalidationProcessor;
    let configService: { get: jest.Mock };
    let dataSource: { query: jest.Mock };
    let tripsCache: jest.Mocked<TripsCacheService>;
    let mockChannel: {
        assertExchange: jest.Mock;
        assertQueue: jest.Mock;
        bindQueue: jest.Mock;
        prefetch: jest.Mock;
        consume: jest.Mock;
        ack: jest.Mock;
        nack: jest.Mock;
        close: jest.Mock;
    };
    let mockConnection: {
        createChannel: jest.Mock;
        close: jest.Mock;
    };
    let consumeHandler: (msg: amqp.ConsumeMessage | null) => Promise<void>;

    beforeEach(async () => {
        configService = {
            get: jest.fn().mockReturnValue('amqp://localhost:5672'),
        };

        dataSource = {
            query: jest.fn().mockResolvedValue([{ event_id: 'evt-1' }]),
        };

        const mockCache = {
            buildTripEpochKey: jest.fn((tripId: string) => `epoch:trip:${tripId}`),
            buildSearchEpochKey: jest.fn(
                (orig: string, dest: string, date: string) => `epoch:search:${orig}:${dest}:${date}`,
            ),
            invalidateTagsAndBumpEpochs: jest.fn().mockResolvedValue(undefined),
        };

        mockChannel = {
            assertExchange: jest.fn().mockResolvedValue(undefined),
            assertQueue: jest.fn().mockResolvedValue(undefined),
            bindQueue: jest.fn().mockResolvedValue(undefined),
            prefetch: jest.fn().mockResolvedValue(undefined),
            consume: jest.fn().mockImplementation((_queue, cb) => {
                consumeHandler = cb;
                return Promise.resolve({ consumerTag: 'tag-1' });
            }),
            ack: jest.fn(),
            nack: jest.fn(),
            close: jest.fn().mockResolvedValue(undefined),
        };

        mockConnection = {
            createChannel: jest.fn().mockResolvedValue(mockChannel),
            close: jest.fn().mockResolvedValue(undefined),
        };

        (amqp.connect as jest.Mock).mockResolvedValue(mockConnection);

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                CacheInvalidationProcessor,
                { provide: ConfigService, useValue: configService },
                { provide: DataSource, useValue: dataSource },
                { provide: TripsCacheService, useValue: mockCache },
            ],
        }).compile();

        processor = module.get(CacheInvalidationProcessor);
        tripsCache = module.get(TripsCacheService);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    const buildMessage = (
        body: unknown,
        options?: { messageId?: string; routingKey?: string },
    ): amqp.ConsumeMessage =>
        ({
            content: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
            properties: {
                messageId: options?.messageId,
            },
            fields: {
                routingKey: options?.routingKey ?? 'catalog.trip.cancelled',
            },
        }) as unknown as amqp.ConsumeMessage;

    it('should connect to RabbitMQ, bind all invalidation routing keys, prefetch 20, and close on destroy', async () => {
        await processor.onModuleInit();

        expect(amqp.connect).toHaveBeenCalledWith('amqp://localhost:5672');
        expect(mockChannel.assertExchange).toHaveBeenCalledWith('enr.events', 'topic', { durable: true });
        expect(mockChannel.assertQueue).toHaveBeenCalledWith('catalog.cache-invalidation.q', { durable: true });
        expect(mockChannel.bindQueue).toHaveBeenCalledTimes(4);
        expect(mockChannel.bindQueue).toHaveBeenCalledWith(
            'catalog.cache-invalidation.q',
            'enr.events',
            'catalog.schedule.published',
        );
        expect(mockChannel.bindQueue).toHaveBeenCalledWith(
            'catalog.cache-invalidation.q',
            'enr.events',
            'catalog.fare.updated',
        );
        expect(mockChannel.bindQueue).toHaveBeenCalledWith(
            'catalog.cache-invalidation.q',
            'enr.events',
            'catalog.trip.cancelled',
        );
        expect(mockChannel.bindQueue).toHaveBeenCalledWith(
            'catalog.cache-invalidation.q',
            'enr.events',
            'catalog.station.updated',
        );
        expect(mockChannel.prefetch).toHaveBeenCalledWith(20);
        expect(mockChannel.consume).toHaveBeenCalledWith(
            'catalog.cache-invalidation.q',
            expect.any(Function),
        );

        await processor.onModuleDestroy();
        expect(mockChannel.close).toHaveBeenCalledTimes(1);
        expect(mockConnection.close).toHaveBeenCalledTimes(1);
    });

    it('should degrade gracefully when RabbitMQ connection fails during onModuleInit', async () => {
        (amqp.connect as jest.Mock).mockRejectedValueOnce(new Error('RabbitMQ unreachable'));

        await expect(processor.onModuleInit()).resolves.toBeUndefined();
        expect(mockChannel.consume).not.toHaveBeenCalled();
    });

    it('should ignore null consumer messages safely', async () => {
        await processor.onModuleInit();
        await consumeHandler(null);

        expect(dataSource.query).not.toHaveBeenCalled();
        expect(mockChannel.ack).not.toHaveBeenCalled();
    });

    it('should ack and skip processing when eventId is missing in payload and properties', async () => {
        await processor.onModuleInit();
        const msg = buildMessage({ tripId: 'trip-1' });

        await consumeHandler(msg);

        expect(dataSource.query).not.toHaveBeenCalled();
        expect(tripsCache.invalidateTagsAndBumpEpochs).not.toHaveBeenCalled();
        expect(mockChannel.ack).toHaveBeenCalledWith(msg);
    });

    it('should skip cache invalidation when inbox insert returns empty (duplicate event)', async () => {
        await processor.onModuleInit();
        dataSource.query.mockResolvedValueOnce([]);

        const msg = buildMessage(
            { eventId: 'evt-dup', payload: { tripId: 'trip-1', serviceDate: '2026-11-20' } },
            { routingKey: 'catalog.trip.cancelled' },
        );

        await consumeHandler(msg);

        expect(dataSource.query).toHaveBeenCalledWith(
            expect.stringContaining('INSERT INTO catalog_inbox_events'),
            ['evt-dup', 'catalog.trip.cancelled'],
        );
        expect(tripsCache.invalidateTagsAndBumpEpochs).not.toHaveBeenCalled();
        expect(mockChannel.ack).toHaveBeenCalledWith(msg);
    });

    it('should invalidate trip, date, and route tags/epochs and ack message on first-time event', async () => {
        await processor.onModuleInit();

        const msg = buildMessage(
            {
                payload: {
                    tripId: 'trip-980',
                    serviceDate: '2026-11-25',
                    originStationId: 'st-cai',
                    destinationStationId: 'st-asw',
                },
            },
            { messageId: 'evt-msg-1', routingKey: 'catalog.schedule.published' },
        );

        await consumeHandler(msg);

        expect(dataSource.query).toHaveBeenCalledWith(
            expect.stringContaining('INSERT INTO catalog_inbox_events'),
            ['evt-msg-1', 'catalog.schedule.published'],
        );

        expect(tripsCache.invalidateTagsAndBumpEpochs).toHaveBeenCalledWith(
            [
                'tag:trip:trip-980',
                'tag:date:2026-11-25',
                'tag:route:st-cai:st-asw',
            ],
            [
                'epoch:trip:trip-980',
                'epoch:search:st-cai:st-asw:2026-11-25',
            ],
        );
        expect(mockChannel.ack).toHaveBeenCalledWith(msg);
        expect(mockChannel.nack).not.toHaveBeenCalled();
    });

    it('should nack message without requeue when JSON parsing or processing fails', async () => {
        await processor.onModuleInit();
        const malformedMsg = buildMessage('{invalid-json');

        await consumeHandler(malformedMsg);

        expect(mockChannel.nack).toHaveBeenCalledWith(malformedMsg, false, false);
        expect(mockChannel.ack).not.toHaveBeenCalled();
    });
});