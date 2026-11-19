import { Injectable, Inject, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

@Injectable()
export class CacheService implements OnModuleDestroy {
    constructor(@Inject('REDIS_CLIENT') private readonly redis: Redis) { }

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
        return this.redis.del(...keys);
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
        return this.redis.incr(epochKey);
    }

    async setIfEpochMatches(
        key: string,
        value: string,
        ttlSeconds: number,
        epochKey: string,
        expectedEpoch: number,
    ): Promise<boolean> {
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
        const keysToDelete = new Set<string>(tags);

        for (const tag of tags) {
            const members = await this.redis.smembers(tag);
            for (const m of members) {
                keysToDelete.add(m);
            }
        }

        if (keysToDelete.size === 0) return 0;
        return this.redis.del(...Array.from(keysToDelete));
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