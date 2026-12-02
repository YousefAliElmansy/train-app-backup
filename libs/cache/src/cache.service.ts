import { Injectable, Inject, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

type RedisWithCustomCommands = Redis & {
    releaseLockAtomic(lockKey: string, ownerToken: string): Promise<number>;
    setIfEpochMatchesAtomic(
        key: string,
        epochKey: string,
        value: string,
        ttlSeconds: string,
        expectedEpoch: string,
    ): Promise<number>;
};

@Injectable()
export class CacheService implements OnModuleDestroy {
    private readonly redisClient: RedisWithCustomCommands;
    private readonly EPOCH_TTL_SECONDS = 604800;

    constructor(@Inject('REDIS_CLIENT') private readonly redis: Redis) {
        this.redisClient = this.redis as RedisWithCustomCommands;

        if (typeof this.redisClient.defineCommand === 'function') {
            this.redisClient.defineCommand('releaseLockAtomic', {
                numberOfKeys: 1,
                lua: `
                    if redis.call("get", KEYS[1]) == ARGV[1] then
                        return redis.call("del", KEYS[1])
                    else
                        return 0
                    end
                `,
            });

            this.redisClient.defineCommand('setIfEpochMatchesAtomic', {
                numberOfKeys: 2,
                lua: `
                    local cur = tonumber(redis.call("get", KEYS[2]) or "0")
                    if cur == tonumber(ARGV[3]) then
                        redis.call("set", KEYS[1], ARGV[1], "EX", tonumber(ARGV[2]))
                        return 1
                    else
                        return 0
                    end
                `,
            });
        }
    }

    async get(key: string): Promise<string | null> {
        return this.redis.get(key);
    }

    async set(key: string, value: string, ttlSeconds?: number): Promise<'OK'> {
        if (ttlSeconds) {
            return this.redis.set(key, value, 'EX', ttlSeconds);
        }
        return this.redis.set(key, value);
    }

    async del(...keys: string[]): Promise<number> {
        if (keys.length === 0) return 0;
        return this.redis.unlink(...keys);
    }

    async acquireLock(
        lockKey: string,
        ownerToken: string,
        ttlMs: number,
    ): Promise<boolean> {
        const res = await this.redis.set(lockKey, ownerToken, 'PX', ttlMs, 'NX');
        return res === 'OK';
    }

    async releaseLock(lockKey: string, ownerToken: string): Promise<void> {
        if (typeof this.redisClient.releaseLockAtomic === 'function') {
            await this.redisClient.releaseLockAtomic(lockKey, ownerToken);
            return;
        }
        const lua = `
            if redis.call("get", KEYS[1]) == ARGV[1] then
                return redis.call("del", KEYS[1])
            else
                return 0
            end
        `;
        await this.redis.eval(lua, 1, lockKey, ownerToken);
    }

    async getEpoch(epochKey: string): Promise<number> {
        const val = await this.redis.get(epochKey);
        return val ? parseInt(val, 10) : 0;
    }

    async bumpEpoch(epochKey: string): Promise<number> {
        const pipeline = this.redis.pipeline();
        pipeline.incr(epochKey);
        pipeline.expire(epochKey, this.EPOCH_TTL_SECONDS);
        const results = await pipeline.exec();
        const incrVal = results?.[0]?.[1];
        return Number(incrVal ?? 1);
    }

    async setIfEpochMatches(
        key: string,
        value: string,
        ttlSeconds: number,
        epochKey: string,
        expectedEpoch: number,
    ): Promise<boolean> {
        if (typeof this.redisClient.setIfEpochMatchesAtomic === 'function') {
            const res = await this.redisClient.setIfEpochMatchesAtomic(
                key,
                epochKey,
                value,
                String(ttlSeconds),
                String(expectedEpoch),
            );
            return Number(res) === 1;
        }

        const lua = `
            local cur = tonumber(redis.call("get", KEYS[2]) or "0")
            if cur == tonumber(ARGV[3]) then
                redis.call("set", KEYS[1], ARGV[1], "EX", tonumber(ARGV[2]))
                return 1
            else
                return 0
            end
        `;
        const res = await this.redis.eval(
            lua,
            2,
            key,
            epochKey,
            value,
            String(ttlSeconds),
            String(expectedEpoch),
        );
        return Number(res) === 1;
    }

    async addKeyToTags(
        key: string,
        tags: string[],
        tagTtlSeconds: number,
    ): Promise<void> {
        if (tags.length === 0) return;
        const pipeline = this.redis.pipeline();
        for (const tag of tags) {
            pipeline.sadd(tag, key);
            pipeline.expire(tag, tagTtlSeconds);
        }
        await pipeline.exec();
    }

    async invalidateByTags(tags: string[]): Promise<number> {
        if (tags.length === 0) return 0;

        const readPipeline = this.redis.pipeline();
        for (const tag of tags) {
            readPipeline.smembers(tag);
        }
        const responses = await readPipeline.exec();

        const keysToDelete = new Set<string>(tags);
        if (responses) {
            for (const [err, members] of responses) {
                if (!err && Array.isArray(members)) {
                    for (const m of members) {
                        keysToDelete.add(String(m));
                    }
                }
            }
        }

        if (keysToDelete.size === 0) return 0;
        return this.redis.unlink(...Array.from(keysToDelete));
    }

    async isHealthy(): Promise<boolean> {
        try {
            const pong = await this.redis.ping();
            return pong === 'PONG';
        } catch {
            return false;
        }
    }

    onModuleDestroy() {
        this.redis.disconnect();
    }
}