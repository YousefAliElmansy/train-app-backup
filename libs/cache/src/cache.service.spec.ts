import { CacheService } from './cache.service';

describe('CacheService', () => {
    let service: CacheService;
    let redisMock: any;
    let pipelineMock: any;

    beforeEach(() => {
        pipelineMock = {
            incr: jest.fn().mockReturnThis(),
            expire: jest.fn().mockReturnThis(),
            sadd: jest.fn().mockReturnThis(),
            smembers: jest.fn().mockReturnThis(),
            exec: jest.fn().mockResolvedValue([]),
        };

        redisMock = {
            defineCommand: jest.fn(),
            get: jest.fn(),
            set: jest.fn(),
            unlink: jest.fn(),
            eval: jest.fn(),
            ping: jest.fn(),
            disconnect: jest.fn(),
            pipeline: jest.fn(() => pipelineMock),
        };

        service = new CacheService(redisMock);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    describe('Initialization & Custom Lua Commands', () => {
        it('should register releaseLockAtomic and setIfEpochMatchesAtomic Lua scripts when defineCommand exists', () => {
            expect(redisMock.defineCommand).toHaveBeenCalledTimes(2);
            expect(redisMock.defineCommand).toHaveBeenCalledWith(
                'releaseLockAtomic',
                expect.objectContaining({ numberOfKeys: 1 }),
            );
            expect(redisMock.defineCommand).toHaveBeenCalledWith(
                'setIfEpochMatchesAtomic',
                expect.objectContaining({ numberOfKeys: 2 }),
            );
        });
    });

    describe('Basic Key-Value Operations (get, set, del)', () => {
        it('should get value by key', async () => {
            redisMock.get.mockResolvedValue('cached-json');
            const res = await service.get('test:key');
            expect(redisMock.get).toHaveBeenCalledWith('test:key');
            expect(res).toBe('cached-json');
        });

        it('should set value with EX when ttlSeconds is provided', async () => {
            redisMock.set.mockResolvedValue('OK');
            const res = await service.set('test:key', 'val', 60);
            expect(redisMock.set).toHaveBeenCalledWith('test:key', 'val', 'EX', 60);
            expect(res).toBe('OK');
        });

        it('should set value without EX when ttlSeconds is omitted', async () => {
            redisMock.set.mockResolvedValue('OK');
            await service.set('test:key', 'val');
            expect(redisMock.set).toHaveBeenCalledWith('test:key', 'val');
        });

        it('should unlink multiple keys and return 0 when no keys are passed', async () => {
            expect(await service.del()).toBe(0);
            expect(redisMock.unlink).not.toHaveBeenCalled();

            redisMock.unlink.mockResolvedValue(2);
            const deleted = await service.del('k1', 'k2');
            expect(redisMock.unlink).toHaveBeenCalledWith('k1', 'k2');
            expect(deleted).toBe(2);
        });
    });

    describe('Distributed Locking (acquireLock, releaseLock)', () => {
        it('should acquire lock using SET PX NX and return true when OK', async () => {
            redisMock.set.mockResolvedValue('OK');
            const acquired = await service.acquireLock('lock:trip:1', 'owner-1', 5000);
            expect(redisMock.set).toHaveBeenCalledWith(
                'lock:trip:1',
                'owner-1',
                'PX',
                5000,
                'NX',
            );
            expect(acquired).toBe(true);
        });

        it('should return false when lock is already held by another owner', async () => {
            redisMock.set.mockResolvedValue(null);
            const acquired = await service.acquireLock('lock:trip:1', 'owner-2', 5000);
            expect(acquired).toBe(false);
        });

        it('should call releaseLockAtomic when custom command is attached', async () => {
            redisMock.releaseLockAtomic = jest.fn().mockResolvedValue(1);
            await service.releaseLock('lock:trip:1', 'owner-1');
            expect(redisMock.releaseLockAtomic).toHaveBeenCalledWith('lock:trip:1', 'owner-1');
            expect(redisMock.eval).not.toHaveBeenCalled();
        });

        it('should fallback to redis.eval when releaseLockAtomic is not attached', async () => {
            redisMock.eval.mockResolvedValue(1);
            await service.releaseLock('lock:trip:1', 'owner-1');
            expect(redisMock.eval).toHaveBeenCalledWith(
                expect.stringContaining('redis.call("del", KEYS[1])'),
                1,
                'lock:trip:1',
                'owner-1',
            );
        });
    });

    describe('Epoch Fencing (getEpoch, bumpEpoch, setIfEpochMatches)', () => {
        it('should return parsed integer epoch or 0 when key is missing', async () => {
            redisMock.get.mockResolvedValueOnce(null);
            expect(await service.getEpoch('epoch:trip:1')).toBe(0);

            redisMock.get.mockResolvedValueOnce('7');
            expect(await service.getEpoch('epoch:trip:1')).toBe(7);
        });

        it('should atomically increment epoch and set 7-day TTL via pipeline', async () => {
            pipelineMock.exec.mockResolvedValue([
                [null, 3],
                [null, 1],
            ]);

            const nextEpoch = await service.bumpEpoch('epoch:trip:1');

            expect(pipelineMock.incr).toHaveBeenCalledWith('epoch:trip:1');
            expect(pipelineMock.expire).toHaveBeenCalledWith('epoch:trip:1', 604800);
            expect(nextEpoch).toBe(3);
        });

        it('should return true from setIfEpochMatches when custom command returns 1', async () => {
            redisMock.setIfEpochMatchesAtomic = jest.fn().mockResolvedValue(1);

            const written = await service.setIfEpochMatches(
                'cache:trip:1',
                '{"price":100}',
                45,
                'epoch:trip:1',
                2,
            );

            expect(redisMock.setIfEpochMatchesAtomic).toHaveBeenCalledWith(
                'cache:trip:1',
                'epoch:trip:1',
                '{"price":100}',
                '45',
                '2',
            );
            expect(written).toBe(true);
        });

        it('should return false from setIfEpochMatches when epoch mismatches (eval fallback)', async () => {
            redisMock.eval.mockResolvedValue(0);

            const written = await service.setIfEpochMatches(
                'cache:trip:1',
                '{"price":100}',
                45,
                'epoch:trip:1',
                2,
            );

            expect(redisMock.eval).toHaveBeenCalledTimes(1);
            expect(written).toBe(false);
        });
    });

    describe('Tag-Based Invalidation (addKeyToTags, invalidateByTags)', () => {
        it('should add cache key to all tags and refresh tag TTLs in a single pipeline', async () => {
            await service.addKeyToTags('cache:search:1', ['tag:trip:1', 'tag:station:cai'], 345);

            expect(pipelineMock.sadd).toHaveBeenCalledWith('tag:trip:1', 'cache:search:1');
            expect(pipelineMock.expire).toHaveBeenCalledWith('tag:trip:1', 345);
            expect(pipelineMock.sadd).toHaveBeenCalledWith('tag:station:cai', 'cache:search:1');
            expect(pipelineMock.expire).toHaveBeenCalledWith('tag:station:cai', 345);
            expect(pipelineMock.exec).toHaveBeenCalledTimes(1);
        });

        it('should skip pipeline if tags array is empty', async () => {
            await service.addKeyToTags('cache:search:1', [], 345);
            expect(redisMock.pipeline).not.toHaveBeenCalled();
        });

        it('should fetch all tag members via pipeline and unlink deduplicated keys + tags', async () => {
            pipelineMock.exec.mockResolvedValue([
                [null, ['cache:search:1', 'cache:search:2']],
                [null, ['cache:search:2', 'cache:details:1']],
            ]);
            redisMock.unlink.mockResolvedValue(5);

            const deletedCount = await service.invalidateByTags(['tag:trip:1', 'tag:station:cai']);

            expect(pipelineMock.smembers).toHaveBeenCalledWith('tag:trip:1');
            expect(pipelineMock.smembers).toHaveBeenCalledWith('tag:station:cai');
            expect(redisMock.unlink).toHaveBeenCalledWith(
                'tag:trip:1',
                'tag:station:cai',
                'cache:search:1',
                'cache:search:2',
                'cache:details:1',
            );
            expect(deletedCount).toBe(5);
        });

        it('should return 0 in invalidateByTags when tags array is empty', async () => {
            const count = await service.invalidateByTags([]);
            expect(count).toBe(0);
            expect(redisMock.unlink).not.toHaveBeenCalled();
        });
    });

    describe('Health & Lifecycle (isHealthy, onModuleDestroy)', () => {
        it('should return true when Redis responds with PONG and false on error', async () => {
            redisMock.ping.mockResolvedValueOnce('PONG');
            expect(await service.isHealthy()).toBe(true);

            redisMock.ping.mockRejectedValueOnce(new Error('Connection refused'));
            expect(await service.isHealthy()).toBe(false);
        });

        it('should disconnect Redis client on module destroy', () => {
            service.onModuleDestroy();
            expect(redisMock.disconnect).toHaveBeenCalledTimes(1);
        });
    });
});