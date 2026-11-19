import { Test, TestingModule } from '@nestjs/testing';
import { CacheService } from 'libs/cache/src';
import { TripsCacheService } from './trips-cache.service';

describe('TripsCacheService', () => {
    let service: TripsCacheService;
    let cacheService: jest.Mocked<CacheService>;

    beforeEach(async () => {
        const mockCache = {
            get: jest.fn(),
            set: jest.fn().mockResolvedValue('OK'),
            setIfEpochMatches: jest.fn().mockResolvedValue(true),
            addKeyToTags: jest.fn().mockResolvedValue(undefined),
            acquireLock: jest.fn().mockResolvedValue(true),
            releaseLock: jest.fn().mockResolvedValue(true),
            getEpoch: jest.fn().mockResolvedValue(1),
            bumpEpoch: jest.fn().mockResolvedValue(2),
            invalidateByTags: jest.fn().mockResolvedValue(0),
        };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                TripsCacheService,
                { provide: CacheService, useValue: mockCache },
            ],
        }).compile();

        service = module.get(TripsCacheService);
        cacheService = module.get(CacheService);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        jest.clearAllMocks();
    });

    describe('key builders', () => {
        it('should build normalized search, trip details, and epoch keys', () => {
            expect(
                service.buildSearchKey({
                    originStationId: 'cai',
                    destinationStationId: 'asw',
                    date: '2026-11-20',
                    passengers: 2,
                    coachClass: 'first_ac',
                    trainType: 'vip',
                    sortBy: 'departure_asc',
                    language: 'ar',
                }),
            ).toBe('catalog:v1:trips:search:cai:asw:2026-11-20:p2:cFIRST_AC:tVIP:sdeparture_asc:ar');

            expect(
                service.buildSearchKey({
                    originStationId: 'cai',
                    destinationStationId: 'asw',
                    date: '2026-11-20',
                    passengers: 1,
                    sortBy: 'price_asc',
                    language: 'en',
                }),
            ).toBe('catalog:v1:trips:search:cai:asw:2026-11-20:p1:cALL:tALL:sprice_asc:en');

            expect(
                service.buildTripDetailsKey({
                    tripId: 'trip-1',
                    originStationId: 'cai',
                    destinationStationId: 'asw',
                    language: 'en',
                }),
            ).toBe('catalog:v1:trips:details:trip-1:ocai:dasw:en');

            expect(
                service.buildTripDetailsKey({
                    tripId: 'trip-1',
                    language: 'ar',
                }),
            ).toBe('catalog:v1:trips:details:trip-1:oNONE:dNONE:ar');

            expect(service.buildSearchEpochKey('cai', 'asw', '2026-11-20')).toBe(
                'catalog:v1:epoch:search:cai:asw:2026-11-20',
            );
            expect(service.buildTripEpochKey('trip-1')).toBe('catalog:v1:epoch:trip:trip-1');
        });
    });

    describe('get & set', () => {
        it('should return parsed value on cache hit and null on cache miss while tracking metrics', async () => {
            cacheService.get
                .mockResolvedValueOnce(null)
                .mockResolvedValueOnce(JSON.stringify({ trips: [1, 2] }));

            const miss = await service.get('k1');
            const hit = await service.get<{ trips: number[] }>('k1');

            expect(miss).toBeNull();
            expect(hit).toEqual({ trips: [1, 2] });
            expect(service.getMetrics()).toMatchObject({
                hits: 1,
                misses: 1,
                hitRate: 0.5,
            });
        });

        it('should handle Redis GET errors gracefully and increment degradedFallbacks', async () => {
            cacheService.get.mockRejectedValue(new Error('Redis connection reset'));

            const res = await service.get('k1');

            expect(res).toBeNull();
            expect(service.getMetrics().degradedFallbacks).toBe(1);
        });

        it('should write with standard set and attach tags when epoch options are omitted', async () => {
            jest.spyOn(Math, 'random').mockReturnValue(0.2); // jitter = Math.floor(0.2 * 15) = 3

            await service.set('k1', { ok: true }, { tags: ['tag:trip:1'], ttlSeconds: 60 });

            expect(cacheService.set).toHaveBeenCalledWith('k1', JSON.stringify({ ok: true }), 63);
            expect(cacheService.addKeyToTags).toHaveBeenCalledWith('k1', ['tag:trip:1'], 363);
        });

        it('should skip tagging and increment staleRebuildsSkipped when setIfEpochMatches returns false', async () => {
            jest.spyOn(Math, 'random').mockReturnValue(0);
            cacheService.setIfEpochMatches.mockResolvedValue(false);

            await service.set(
                'k1',
                { ok: true },
                { epochKey: 'ep:1', expectedEpoch: 5, tags: ['tag:1'] },
            );

            expect(cacheService.setIfEpochMatches).toHaveBeenCalledWith(
                'k1',
                JSON.stringify({ ok: true }),
                45,
                'ep:1',
                5,
            );
            expect(cacheService.addKeyToTags).not.toHaveBeenCalled();
            expect(service.getMetrics().staleRebuildsSkipped).toBe(1);
        });
    });

    describe('getOrLoad', () => {
        const opts = {
            key: 'search:k1',
            epochKey: 'epoch:k1',
            tags: ['tag:date:2026-11-20'],
            ttlSeconds: 30,
        };

        it('should return immediately on initial cache hit without acquiring lock or calling loader', async () => {
            cacheService.get.mockResolvedValue(JSON.stringify({ cached: true }));
            const loader = jest.fn();

            const res = await service.getOrLoad(opts, loader);

            expect(res).toEqual({ cached: true });
            expect(cacheService.acquireLock).not.toHaveBeenCalled();
            expect(loader).not.toHaveBeenCalled();
        });

        it('should acquire lock, execute loader, store with epoch & tags, and release lock on cache miss', async () => {
            cacheService.get
                .mockResolvedValueOnce(null) // initial get
                .mockResolvedValueOnce(null); // doubleCheck inside lock
            cacheService.acquireLock.mockResolvedValue(true);
            cacheService.getEpoch.mockResolvedValue(7);

            const loader = jest.fn().mockResolvedValue({ fresh: true });

            const res = await service.getOrLoad(opts, loader);

            expect(res).toEqual({ fresh: true });
            expect(loader).toHaveBeenCalledTimes(1);
            expect(cacheService.setIfEpochMatches).toHaveBeenCalledWith(
                'search:k1',
                JSON.stringify({ fresh: true }),
                expect.any(Number),
                'epoch:k1',
                7,
            );
            expect(cacheService.addKeyToTags).toHaveBeenCalledWith(
                'search:k1',
                ['tag:date:2026-11-20'],
                expect.any(Number),
            );
            expect(cacheService.releaseLock).toHaveBeenCalledWith('lock:search:k1', expect.any(String));
        });

        it('should return value from doubleCheck inside lock if another worker populated it just before lock acquisition', async () => {
            cacheService.get
                .mockResolvedValueOnce(null)
                .mockResolvedValueOnce(JSON.stringify({ populatedByPeer: true }));
            cacheService.acquireLock.mockResolvedValue(true);

            const loader = jest.fn();
            const res = await service.getOrLoad(opts, loader);

            expect(res).toEqual({ populatedByPeer: true });
            expect(loader).not.toHaveBeenCalled();
            expect(cacheService.releaseLock).toHaveBeenCalledTimes(1);
        });

        it('should coalesce concurrent waiters when lock is held and return once leader populates cache', async () => {
            cacheService.get
                .mockResolvedValueOnce(null) // initial miss
                .mockResolvedValueOnce(null) // first poll
                .mockResolvedValueOnce(JSON.stringify({ fromLeader: true })); // second poll
            cacheService.acquireLock.mockResolvedValue(false);

            const loader = jest.fn();
            const res = await service.getOrLoad({ ...opts, waitTimeoutMs: 500 }, loader);

            expect(res).toEqual({ fromLeader: true });
            expect(loader).not.toHaveBeenCalled();
            expect(service.getMetrics().coalescedWaits).toBe(1);
        });

        it('should fallback to loader if wait timeout expires while lock is still held', async () => {
            cacheService.get.mockResolvedValue(null);
            cacheService.acquireLock.mockResolvedValue(false);

            const loader = jest.fn().mockResolvedValue({ fallbackAfterTimeout: true });
            const res = await service.getOrLoad({ ...opts, waitTimeoutMs: 40 }, loader);

            expect(res).toEqual({ fallbackAfterTimeout: true });
            expect(loader).toHaveBeenCalledTimes(1);
            expect(service.getMetrics().coalescedWaits).toBe(1);
        });

        it('should bypass lock and call loader directly when Redis acquireLock throws', async () => {
            cacheService.get.mockResolvedValueOnce(null);
            cacheService.acquireLock.mockRejectedValue(new Error('Redis down'));

            const loader = jest.fn().mockResolvedValue({ dbFallback: true });
            const res = await service.getOrLoad(opts, loader);

            expect(res).toEqual({ dbFallback: true });
            expect(loader).toHaveBeenCalledTimes(1);
            expect(service.getMetrics().degradedFallbacks).toBe(1);
        });
    });

    describe('invalidateTagsAndBumpEpochs', () => {
        it('should bump all epoch keys, invalidate tags, and add deleted count to invalidations metric', async () => {
            cacheService.invalidateByTags.mockResolvedValue(4);

            await service.invalidateTagsAndBumpEpochs(
                ['tag:trip:1', 'tag:date:2026-11-20'],
                ['epoch:trip:1', 'epoch:search:cai:asw:2026-11-20'],
            );

            expect(cacheService.bumpEpoch).toHaveBeenCalledTimes(2);
            expect(cacheService.bumpEpoch).toHaveBeenNthCalledWith(1, 'epoch:trip:1');
            expect(cacheService.bumpEpoch).toHaveBeenNthCalledWith(2, 'epoch:search:cai:asw:2026-11-20');
            expect(cacheService.invalidateByTags).toHaveBeenCalledWith([
                'tag:trip:1',
                'tag:date:2026-11-20',
            ]);
            expect(service.getMetrics().invalidations).toBe(4);
        });

        it('should swallow errors during invalidation without throwing', async () => {
            cacheService.bumpEpoch.mockRejectedValue(new Error('Redis timeout'));

            await expect(
                service.invalidateTagsAndBumpEpochs(['tag:1'], ['epoch:1']),
            ).resolves.toBeUndefined();
        });
    });
});