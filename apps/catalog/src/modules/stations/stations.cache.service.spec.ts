import { Test, TestingModule } from '@nestjs/testing';
import { CacheService } from 'libs/cache/src';
import { StationsCacheService, CachedGovernorateGroup } from './stations.cache.service';

describe('StationsCacheService', () => {
    let service: StationsCacheService;
    let cacheService: jest.Mocked<CacheService>;

    const CACHE_KEY = 'catalog:stations:v1:grouped';

    const mockGroups: CachedGovernorateGroup[] = [
        {
            id: 'gov-1',
            code: 'CAI',
            name_ar: 'القاهرة',
            name_en: 'Cairo',
            normalized_name_ar: 'القاهره',
            normalized_name_en: 'cairo',
            display_order: 1,
            stations: [
                {
                    id: 'st-1',
                    code: 'CAI-RMS',
                    name_ar: 'محطة رمسيس',
                    name_en: 'Ramsis Station',
                    city_ar: 'القاهرة',
                    city_en: 'Cairo',
                    normalized_name_ar: 'محطه رمسيس',
                    normalized_name_en: 'ramsis station',
                    normalized_city_ar: 'القاهره',
                    normalized_city_en: 'cairo',
                    aliases: ['مصر'],
                },
            ],
        },
    ];

    beforeEach(async () => {
        const mockCache = {
            get: jest.fn(),
            set: jest.fn(),
            del: jest.fn(),
        };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                StationsCacheService,
                { provide: CacheService, useValue: mockCache },
            ],
        }).compile();

        service = module.get(StationsCacheService);
        cacheService = module.get(CacheService);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        jest.clearAllMocks();
    });

    describe('getAllGrouped & getMetrics', () => {
        it('should start with zeroed metrics and 0% hitRate', () => {
            expect(service.getMetrics()).toEqual({
                hits: 0,
                misses: 0,
                hitRate: 0,
            });
        });

        it('should return null and increment misses on cache miss', async () => {
            cacheService.get.mockResolvedValue(null);

            const result = await service.getAllGrouped();

            expect(cacheService.get).toHaveBeenCalledWith(CACHE_KEY);
            expect(result).toBeNull();
            expect(service.getMetrics()).toEqual({
                hits: 0,
                misses: 1,
                hitRate: 0,
            });
        });

        it('should parse and return cached data and increment hits on cache hit', async () => {
            cacheService.get.mockResolvedValue(JSON.stringify(mockGroups));

            const result = await service.getAllGrouped();

            expect(result).toEqual(mockGroups);
            expect(service.getMetrics()).toEqual({
                hits: 1,
                misses: 0,
                hitRate: 100,
            });
        });

        it('should calculate accurate hitRate across multiple hits and misses', async () => {
            cacheService.get
                .mockResolvedValueOnce(null)
                .mockResolvedValueOnce(JSON.stringify(mockGroups))
                .mockResolvedValueOnce(JSON.stringify(mockGroups));

            await service.getAllGrouped();
            await service.getAllGrouped();
            await service.getAllGrouped();

            expect(service.getMetrics()).toEqual({
                hits: 2,
                misses: 1,
                hitRate: 66.67,
            });
        });

        it('should degrade gracefully to null on Redis errors and recover when connection returns', async () => {
            cacheService.get.mockRejectedValueOnce(new Error('ECONNREFUSED'));

            const downResult = await service.getAllGrouped();
            expect(downResult).toBeNull();
            expect(service.getMetrics()).toEqual({ hits: 0, misses: 1, hitRate: 0 });

            // Subsequent successful call restores connection state
            cacheService.get.mockResolvedValueOnce(JSON.stringify(mockGroups));
            const recoveredResult = await service.getAllGrouped();
            expect(recoveredResult).toEqual(mockGroups);
            expect(service.getMetrics()).toEqual({ hits: 1, misses: 1, hitRate: 50 });
        });
    });

    describe('setAllGrouped', () => {
        it('should serialize groups and store in cache with 24h base TTL plus jitter', async () => {
            jest.spyOn(Math, 'random').mockReturnValue(0.5); // jitter = Math.floor(0.5 * 3600) = 1800
            cacheService.set.mockResolvedValue('OK');

            await service.setAllGrouped(mockGroups);

            expect(cacheService.set).toHaveBeenCalledWith(
                CACHE_KEY,
                JSON.stringify(mockGroups),
                86400 + 1800,
            );
        });

        it('should swallow cache write errors silently without throwing', async () => {
            cacheService.set.mockRejectedValue(new Error('Redis OOM'));

            await expect(service.setAllGrouped(mockGroups)).resolves.toBeUndefined();
        });
    });

    describe('invalidate', () => {
        it('should delete the grouped stations cache key', async () => {
            cacheService.del.mockResolvedValue(undefined as any);

            await service.invalidate();

            expect(cacheService.del).toHaveBeenCalledWith(CACHE_KEY);
        });

        it('should handle cache deletion errors gracefully without throwing', async () => {
            cacheService.del.mockRejectedValue(new Error('Redis timeout'));

            await expect(service.invalidate()).resolves.toBeUndefined();
        });
    });
});