import * as amqp from 'amqplib';
import { CacheInvalidationProcessor } from './cache-invalidation.processor';

jest.mock('amqplib');

describe('CacheInvalidationProcessor', () => {
    let processor: CacheInvalidationProcessor;
    let configService: any;
    let dataSource: any;
    let tripsCache: any;
    let stationsCache: any;
    let mockChannel: any;
    let mockConnection: any;
    let consumeCallback: ((msg: amqp.ConsumeMessage | null) => Promise<void>) | undefined;

    const createMessage = (
        routingKey: string,
        body: Record<string, any>,
        messageId?: string,
    ): amqp.ConsumeMessage =>
        ({
            content: Buffer.from(JSON.stringify(body)),
            fields: { routingKey } as any,
            properties: { messageId } as any,
        }) as amqp.ConsumeMessage;

    beforeEach(() => {
        consumeCallback = undefined;

        mockChannel = {
            assertExchange: jest.fn().mockResolvedValue(undefined),
            assertQueue: jest.fn().mockResolvedValue(undefined),
            bindQueue: jest.fn().mockResolvedValue(undefined),
            prefetch: jest.fn().mockResolvedValue(undefined),
            consume: jest.fn().mockImplementation((_q, cb) => {
                consumeCallback = cb;
                return Promise.resolve();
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

        configService = {
            get: jest.fn().mockReturnValue('amqp://guest:guest@localhost:5672'),
        };

        dataSource = {
            query: jest.fn(),
        };

        tripsCache = {
            buildTripEpochKey: jest.fn((id: string) => `catalog:v1:epoch:trip:${id}`),
            buildSearchEpochKey: jest.fn(
                (o: string, d: string, date: string) => `catalog:v1:epoch:search:${o}:${d}:${date}`,
            ),
            invalidateTagsAndBumpEpochs: jest.fn().mockResolvedValue(undefined),
        };

        stationsCache = {
            invalidate: jest.fn().mockResolvedValue(undefined),
        };

        processor = new CacheInvalidationProcessor(
            configService,
            dataSource,
            tripsCache,
            stationsCache,
        );
    });

    afterEach(async () => {
        await processor.onModuleDestroy();
        jest.clearAllMocks();
    });

    it('should bind all 4 catalog routing keys on module init', async () => {
        await processor.onModuleInit();

        expect(mockChannel.assertExchange).toHaveBeenCalledWith('enr.events', 'topic', { durable: true });
        expect(mockChannel.assertQueue).toHaveBeenCalledWith('catalog.cache-invalidation.q', { durable: true });
        expect(mockChannel.bindQueue).toHaveBeenCalledTimes(4);
        expect(mockChannel.bindQueue).toHaveBeenCalledWith(
            'catalog.cache-invalidation.q',
            'enr.events',
            'catalog.station.updated',
        );
        expect(mockChannel.prefetch).toHaveBeenCalledWith(20);
    });

    it('should invalidate stations cache and station trip tags on catalog.station.updated', async () => {
        await processor.onModuleInit();
        dataSource.query.mockResolvedValue([{ event_id: 'evt-station-1' }]);

        const msg = createMessage('catalog.station.updated', {
            eventId: 'evt-station-1',
            payload: { stationId: 'st-cairo-uuid' },
        });

        await consumeCallback!(msg);

        expect(stationsCache.invalidate).toHaveBeenCalledTimes(1);
        expect(tripsCache.invalidateTagsAndBumpEpochs).toHaveBeenCalledWith(
            ['tag:station:st-cairo-uuid'],
            [],
        );
        expect(mockChannel.ack).toHaveBeenCalledWith(msg);
    });

    it('should invalidate trip, route, date tags and bump epochs on catalog.fare.updated', async () => {
        await processor.onModuleInit();
        dataSource.query.mockResolvedValue([{ event_id: 'evt-fare-1' }]);

        const msg = createMessage('catalog.fare.updated', {
            eventId: 'evt-fare-1',
            payload: {
                tripId: 'trip-123',
                originStationId: 'st-1',
                destinationStationId: 'st-2',
                serviceDate: '2026-11-22',
            },
        });

        await consumeCallback!(msg);

        expect(stationsCache.invalidate).not.toHaveBeenCalled();
        expect(tripsCache.invalidateTagsAndBumpEpochs).toHaveBeenCalledWith(
            ['tag:trip:trip-123', 'tag:date:2026-11-22', 'tag:route:st-1:st-2'],
            [
                'catalog:v1:epoch:trip:trip-123',
                'catalog:v1:epoch:search:st-1:st-2:2026-11-22',
            ],
        );
        expect(mockChannel.ack).toHaveBeenCalledWith(msg);
    });

    it('should skip duplicate events (Inbox Pattern) and still ack the message', async () => {
        await processor.onModuleInit();
        dataSource.query.mockResolvedValue([]); // ON CONFLICT DO NOTHING

        const msg = createMessage('catalog.trip.cancelled', {
            eventId: 'evt-dup-1',
            payload: { tripId: 'trip-123' },
        });

        await consumeCallback!(msg);

        expect(tripsCache.invalidateTagsAndBumpEpochs).not.toHaveBeenCalled();
        expect(stationsCache.invalidate).not.toHaveBeenCalled();
        expect(mockChannel.ack).toHaveBeenCalledWith(msg);
    });

    it('should nack without requeue when message processing throws an error', async () => {
        await processor.onModuleInit();
        dataSource.query.mockRejectedValue(new Error('DB connection lost'));

        const msg = createMessage('catalog.fare.updated', {
            eventId: 'evt-err-1',
            payload: { tripId: 'trip-123' },
        });

        await consumeCallback!(msg);

        expect(mockChannel.nack).toHaveBeenCalledWith(msg, false, false);
        expect(mockChannel.ack).not.toHaveBeenCalled();
    });
});