import { Injectable, Logger } from '@nestjs/common';
import { CacheService } from 'libs/cache/src';

export interface CachedStationItem {
    id: string;
    code: string;
    name_ar: string;
    name_en: string;
    city_ar: string;
    city_en: string;
    normalized_name_ar: string;
    normalized_name_en: string;
    normalized_city_ar: string;
    normalized_city_en: string;
    aliases: string[];
}

export interface CachedGovernorateGroup {
    id: string;
    code: string;
    name_ar: string;
    name_en: string;
    normalized_name_ar: string;
    normalized_name_en: string;
    display_order: number;
    stations: CachedStationItem[];
}

@Injectable()
export class StationsCacheService {
    private readonly logger = new Logger(StationsCacheService.name);

    private readonly CACHE_KEY = 'catalog:stations:v1:grouped';
    private readonly BASE_TTL_SECONDS = 86400;
    private readonly JITTER_MAX_SECONDS = 3600;

    private isRedisDown = false;
    private hits = 0;
    private misses = 0;

    constructor(private readonly cacheService: CacheService) { }

    async getAllGrouped(): Promise<CachedGovernorateGroup[] | null> {
        try {
            const raw = await this.cacheService.get(this.CACHE_KEY);
            if (this.isRedisDown) {
                this.isRedisDown = false;
                this.logger.log('Redis connection restored for StationsCache.');
            }
            if (!raw) {
                this.misses++;
                return null;
            }
            this.hits++;
            return JSON.parse(raw) as CachedGovernorateGroup[];
        } catch (err) {
            this.misses++;
            if (!this.isRedisDown) {
                this.isRedisDown = true;
                this.logger.warn(`Redis unavailable (falling back to Postgres): ${(err as Error).message}`);
            }
            return null;
        }
    }

    async setAllGrouped(data: CachedGovernorateGroup[]): Promise<void> {
        try {
            const jitter = Math.floor(Math.random() * this.JITTER_MAX_SECONDS);
            const ttl = this.BASE_TTL_SECONDS + jitter;
            await this.cacheService.set(this.CACHE_KEY, JSON.stringify(data), ttl);
        } catch {
        }
    }

    async invalidate(): Promise<void> {
        try {
            await this.cacheService.del(this.CACHE_KEY);
            this.logger.log(`Invalidated cache key: ${this.CACHE_KEY}`);
        } catch (err) {
            this.logger.warn(`Failed to invalidate ${this.CACHE_KEY}: ${(err as Error).message}`);
        }
    }

    getMetrics() {
        const total = this.hits + this.misses;
        return {
            hits: this.hits,
            misses: this.misses,
            hitRate: total > 0 ? Number(((this.hits / total) * 100).toFixed(2)) : 0,
        };
    }
}