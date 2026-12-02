import { Test, TestingModule } from '@nestjs/testing';
import { TripsCacheService } from './trips-cache.service';
import { CacheService } from 'libs/cache/src';

describe('TripsCacheService', () => {
    let service: TripsCacheService;
    let cacheMock: {
        get: jest.Mock;
        set: jest.Mock;
        setIfEpochMatches: jest.Mock;
        addKeyToTags: jest.Mock;
        acquireLock: jest.Mock;
        releaseLock: jest.Mock;
        getEpoch: jest.Mock;
        bumpEpoch: jest.Mock;
        invalidateByTags: jest.Mock;
    };

    beforeEach(async () => {
        cacheMock = {
            get: jest.fn(),
            set: jest.fn(),
            setIfEpochMatches: jest.fn(),
            addKeyToTags: jest.fn(),
            acquireLock: jest.fn(),
            releaseLock: jest.fn().mockResolvedValue(undefined),
            getEpoch: jest.fn(),
            bumpEpoch: jest.fn(),
            invalidateByTags: jest.fn(),
        };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                TripsCacheService,
                {
                    provide: CacheService,
                    useValue: cacheMock,
                },
            ],
        }).compile();

        service = module.get(TripsCacheService);
    });

    describe('Key Builders', () => {
        it('should build normalized search key with default ALL values', () => {
            const key = service.buildSearchKey({
                originStationId: 'st-1',
                destinationStationId: 'st-2',
                date: '2026-11-25',
                passengers: 2,
                sortBy: 'departure_asc',
                language: 'ar',
            });

            expect(key).toBe('catalog:v1:trips:search:st-1:st-2:2026-11-25:p2:cALL:tALL:sdeparture_asc:ar');
        });

        it('should build trip details key with NONE when stations are omitted', () => {
            const key = service.buildTripDetailsKey({
                tripId: 'trip-1',
                language: 'en',
            });

            expect(key).toBe('catalog:v1:trips:details:trip-1:oNONE:dNONE:en');
        });

        it('should build sorted availability key regardless of tripIds input order', () => {
            const key1 = service.buildAvailabilityKey({
                originStationId: 'st-1',
                destinationStationId: 'st-2',
                date: '2026-11-25',
                tripIds: ['trip-b', 'trip-a', 'trip-c'],
            });

            const key2 = service.buildAvailabilityKey({
                originStationId: 'st-1',
                destinationStationId: 'st-2',
                date: '2026-11-25',
                tripIds: ['trip-c', 'trip-a', 'trip-b'],
            });

            expect(key1).toBe('avail:v1:st-1:st-2:2026-11-25:trip-a,trip-b,trip-c');
            expect(key1).toBe(key2);
        });

        it('should build availability epoch key', () => {
            expect(service.buildAvailabilityEpochKey('2026-11-25')).toBe('avail:epoch:2026-11-25');
        });
    });

    describe('get & set', () => {
        it('should return parsed JSON on cache hit and increment hits metric', async () => {
            cacheMock.get.mockResolvedValue(JSON.stringify({ ok: true }));

            const res = await service.get('test-key');

            expect(res).toEqual({ ok: true });
            expect(service.getMetrics().hits).toBe(1);
            expect(service.getMetrics().misses).toBe(0);
        });

        it('should return null on cache miss and increment misses metric', async () => {
            cacheMock.get.mockResolvedValue(null);

            const res = await service.get('missing-key');

            expect(res).toBeNull();
            expect(service.getMetrics().misses).toBe(1);
        });

        it('should degrade gracefully when Redis GET throws an error', async () => {
            cacheMock.get.mockRejectedValue(new Error('Redis connection refused'));

            const res = await service.get('any-key');

            expect(res).toBeNull();
            expect(service.getMetrics().degradedFallbacks).toBe(1);
        });

        it('should skip stale write and increment staleRebuildsSkipped when epoch changed', async () => {
            cacheMock.setIfEpochMatches.mockResolvedValue(false);

            await service.set(
                'test-key',
                { data: 123 },
                { epochKey: 'epoch-key', expectedEpoch: 1, tags: ['tag:1'], ttlSeconds: 15 },
            );

            expect(service.getMetrics().staleRebuildsSkipped).toBe(1);
            expect(cacheMock.addKeyToTags).not.toHaveBeenCalled();
        });

        it('should write cache and attach tags when epoch matches', async () => {
            cacheMock.setIfEpochMatches.mockResolvedValue(true);

            await service.set(
                'test-key',
                { data: 123 },
                { epochKey: 'epoch-key', expectedEpoch: 1, tags: ['tag:1'], ttlSeconds: 15 },
            );

            expect(cacheMock.setIfEpochMatches).toHaveBeenCalled();
            expect(cacheMock.addKeyToTags).toHaveBeenCalledWith('test-key', ['tag:1'], expect.any(Number));
        });
    });

    describe('getOrLoad', () => {
        it('should return cached data immediately without acquiring lock', async () => {
            cacheMock.get.mockResolvedValue(JSON.stringify({ cached: 'yes' }));
            const loader = jest.fn();

            const result = await service.getOrLoad(
                { key: 'k1', epochKey: 'ep1' },
                loader,
            );

            expect(result).toEqual({ cached: 'yes' });
            expect(cacheMock.acquireLock).not.toHaveBeenCalled();
            expect(loader).not.toHaveBeenCalled();
        });

        it('should acquire lock, execute loader, store in cache, and release lock on cache miss', async () => {
            cacheMock.get.mockResolvedValue(null);
            cacheMock.acquireLock.mockResolvedValue(true);
            cacheMock.getEpoch.mockResolvedValue(5);
            cacheMock.setIfEpochMatches.mockResolvedValue(true);

            const loader = jest.fn().mockResolvedValue({ fresh: 'data' });

            const result = await service.getOrLoad(
                { key: 'k1', epochKey: 'ep1', tags: ['t1'], ttlSeconds: 15 },
                loader,
            );

            expect(result).toEqual({ fresh: 'data' });
            expect(loader).toHaveBeenCalledTimes(1);
            expect(cacheMock.setIfEpochMatches).toHaveBeenCalledWith(
                'k1',
                JSON.stringify({ fresh: 'data' }),
                expect.any(Number),
                'ep1',
                5,
            );
            expect(cacheMock.releaseLock).toHaveBeenCalled();
        });

        it('should coalesce concurrent requests when lock is held by another worker', async () => {
            cacheMock.get
                .mockResolvedValueOnce(null) // الفحص الأول: فاضي
                .mockResolvedValueOnce(JSON.stringify({ populated: 'by-other-worker' })); // بعد الانتظار: اتملى
            cacheMock.acquireLock.mockResolvedValue(false);

            const loader = jest.fn();

            const result = await service.getOrLoad(
                { key: 'k1', epochKey: 'ep1', waitTimeoutMs: 500 },
                loader,
            );

            expect(result).toEqual({ populated: 'by-other-worker' });
            expect(service.getMetrics().coalescedWaits).toBe(1);
            expect(loader).not.toHaveBeenCalled();
        });

        it('should fallback directly to loader when Redis lock acquisition fails', async () => {
            cacheMock.get.mockResolvedValue(null);
            cacheMock.acquireLock.mockRejectedValue(new Error('Redis timeout'));

            const loader = jest.fn().mockResolvedValue({ fallback: true });

            const result = await service.getOrLoad(
                { key: 'k1', epochKey: 'ep1' },
                loader,
            );

            expect(result).toEqual({ fallback: true });
            expect(loader).toHaveBeenCalledTimes(1);
            expect(service.getMetrics().degradedFallbacks).toBeGreaterThan(0);
        });
    });

    describe('invalidateTagsAndBumpEpochs', () => {
        it('should bump all epochs and invalidate tags', async () => {
            cacheMock.invalidateByTags.mockResolvedValue(4);

            await service.invalidateTagsAndBumpEpochs(
                ['tag:route:1:2'],
                ['epoch:1', 'epoch:2'],
            );

            expect(cacheMock.bumpEpoch).toHaveBeenCalledTimes(2);
            expect(cacheMock.invalidateByTags).toHaveBeenCalledWith(['tag:route:1:2']);
            expect(service.getMetrics().invalidations).toBe(4);
        });
    });
});