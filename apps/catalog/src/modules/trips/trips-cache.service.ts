import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { CacheService } from 'libs/cache/src';

export interface SearchTripsCacheKeyParams {
    originStationId: string;
    destinationStationId: string;
    date: string;
    passengers: number;
    coachClass?: string;
    trainType?: string;
    sortBy: string;
    language: string;
}

export interface TripDetailsCacheKeyParams {
    tripId: string;
    originStationId?: string;
    destinationStationId?: string;
    language: string;
}

export interface CacheReadThroughOptions {
    key: string;
    epochKey: string;
    tags?: string[];
    ttlSeconds?: number;
    lockTtlMs?: number;
    waitTimeoutMs?: number;
}

@Injectable()
export class TripsCacheService {
    private readonly logger = new Logger(TripsCacheService.name);
    private readonly BASE_TTL_SECONDS = 45;
    private readonly JITTER_SECONDS = 15;

    private metrics = {
        hits: 0,
        misses: 0,
        coalescedWaits: 0,
        staleRebuildsSkipped: 0,
        invalidations: 0,
        degradedFallbacks: 0,
    };

    constructor(private readonly cacheService: CacheService) { }

    getMetrics() {
        const total = this.metrics.hits + this.metrics.misses;
        return {
            ...this.metrics,
            hitRate: total > 0 ? Number((this.metrics.hits / total).toFixed(4)) : 0,
        };
    }

    buildSearchKey(params: SearchTripsCacheKeyParams): string {
        const cls = params.coachClass ? params.coachClass.toUpperCase() : 'ALL';
        const type = params.trainType ? params.trainType.toUpperCase() : 'ALL';
        return `catalog:v1:trips:search:${params.originStationId}:${params.destinationStationId}:${params.date}:p${params.passengers}:c${cls}:t${type}:s${params.sortBy}:${params.language}`;
    }

    buildTripDetailsKey(params: TripDetailsCacheKeyParams): string {
        const orig = params.originStationId || 'NONE';
        const dest = params.destinationStationId || 'NONE';
        return `catalog:v1:trips:details:${params.tripId}:o${orig}:d${dest}:${params.language}`;
    }

    buildSearchEpochKey(originId: string, destId: string, date: string): string {
        return `catalog:v1:epoch:search:${originId}:${destId}:${date}`;
    }

    buildTripEpochKey(tripId: string): string {
        return `catalog:v1:epoch:trip:${tripId}`;
    }

    async get<T>(key: string): Promise<T | null> {
        try {
            const raw = await this.cacheService.get(key);
            if (!raw) {
                this.metrics.misses++;
                return null;
            }
            this.metrics.hits++;
            return JSON.parse(raw) as T;
        } catch (err) {
            this.metrics.degradedFallbacks++;
            this.logger.warn(
                `[DEGRADED] Redis GET failed for ${key}: ${(err as Error).message}`,
            );
            return null;
        }
    }

    async set<T>(
        key: string,
        value: T,
        options?: { epochKey?: string; expectedEpoch?: number; tags?: string[]; ttlSeconds?: number },
    ): Promise<void> {
        try {
            const ttl =
                (options?.ttlSeconds ?? this.BASE_TTL_SECONDS) +
                Math.floor(Math.random() * this.JITTER_SECONDS);
            const serialized = JSON.stringify(value);

            if (options?.epochKey !== undefined && options?.expectedEpoch !== undefined) {
                const written = await this.cacheService.setIfEpochMatches(
                    key,
                    serialized,
                    ttl,
                    options.epochKey,
                    options.expectedEpoch,
                );
                if (!written) {
                    this.metrics.staleRebuildsSkipped++;
                    this.logger.debug(
                        `Skipped stale cache write for ${key} because cache was invalidated during rebuild.`,
                    );
                    return;
                }
            } else {
                await this.cacheService.set(key, serialized, ttl);
            }

            if (options?.tags && options.tags.length > 0) {
                await this.cacheService.addKeyToTags(key, options.tags, ttl + 300);
            }
        } catch (err) {
            this.metrics.degradedFallbacks++;
            this.logger.warn(
                `[DEGRADED] Redis SET failed for ${key}: ${(err as Error).message}`,
            );
        }
    }


    async getOrLoad<T>(
        opts: CacheReadThroughOptions,
        loader: () => Promise<T>,
    ): Promise<T> {
        const immediate = await this.get<T>(opts.key);
        if (immediate !== null) return immediate;

        const lockKey = `lock:${opts.key}`;
        const ownerToken = randomUUID();
        const lockTtlMs = opts.lockTtlMs ?? 5000;
        const waitTimeoutMs = opts.waitTimeoutMs ?? 3000;

        let lockAcquired = false;
        let redisAvailable = true;

        try {
            lockAcquired = await this.cacheService.acquireLock(
                lockKey,
                ownerToken,
                lockTtlMs,
            );
        } catch {
            redisAvailable = false;
            this.metrics.degradedFallbacks++;
        }

        if (!redisAvailable) {
            return loader();
        }

        if (lockAcquired) {
            try {
                const doubleCheck = await this.cacheService.get(opts.key);
                if (doubleCheck) {
                    this.metrics.hits++;
                    return JSON.parse(doubleCheck) as T;
                }

                const epochBeforeLoad = await this.cacheService.getEpoch(opts.epochKey);
                const freshData = await loader();

                await this.set(opts.key, freshData, {
                    epochKey: opts.epochKey,
                    expectedEpoch: epochBeforeLoad,
                    tags: opts.tags,
                    ttlSeconds: opts.ttlSeconds,
                });

                return freshData;
            } catch (err) {
                this.metrics.degradedFallbacks++;
                this.logger.warn(
                    `[DEGRADED] Redis read-through failed for ${opts.key}: ${(err as Error).message}`,
                );
                return loader();
            } finally {
                await this.cacheService.releaseLock(lockKey, ownerToken).catch(() => { });
            }
        }

        this.metrics.coalescedWaits++;
        const deadline = Date.now() + waitTimeoutMs;
        while (Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 35));
            try {
                const populated = await this.cacheService.get(opts.key);
                if (populated) {
                    this.metrics.hits++;
                    return JSON.parse(populated) as T;
                }
            } catch {
                this.metrics.degradedFallbacks++;
                break;
            }
        }

        return loader();
    }


    async invalidateTagsAndBumpEpochs(
        tags: string[],
        epochKeys: string[],
    ): Promise<void> {
        try {
            for (const ep of epochKeys) {
                await this.cacheService.bumpEpoch(ep);
            }
            const deleted = await this.cacheService.invalidateByTags(tags);
            this.metrics.invalidations += deleted;
        } catch (err) {
            this.logger.warn(
                `Cache invalidation warning: ${(err as Error).message}`,
            );
        }
    }


    // ==================== SEAT-4: Versioned Availability & Health ====================

    private availabilityMetrics = {
        versionedReads: 0,
        staleEventsIgnored: 0,
        coalescedFlushes: 0,
        coalescedEventsDropped: 0,
        inventoryFallbackCalls: 0,
        unknownDegradedResponses: 0,
    };

    getAvailabilityHealth() {
        const isDegraded =
            this.metrics.degradedFallbacks > 0 ||
            this.availabilityMetrics.unknownDegradedResponses > 0;

        return {
            status: isDegraded ? ('DEGRADED' as const) : ('HEALTHY' as const),
            cache: this.getMetrics(),
            availability: { ...this.availabilityMetrics },
        };
    }

    recordStaleAvailabilityEvent() {
        this.availabilityMetrics.staleEventsIgnored++;
    }

    recordCoalescedBatch(eventsCount: number) {
        this.availabilityMetrics.coalescedFlushes++;
        if (eventsCount > 1) {
            this.availabilityMetrics.coalescedEventsDropped += eventsCount - 1;
        }
    }

    recordInventoryFallback() {
        this.availabilityMetrics.inventoryFallbackCalls++;
    }

    recordUnknownDegraded() {
        this.availabilityMetrics.unknownDegradedResponses++;
    }

    buildTripAvailabilityVersionKey(tripId: string): string {
        return `avail:ver:trip:${tripId}`;
    }

    /**
     * يحفظ أحدث رقم إصدار للرحلة فقط إذا كان أكبر من المخزن حالياً.
     * يرجع true إذا تم التحديث، و false إذا كان الحدث قديماً (Stale).
     */
    async advanceTripAvailabilityVersion(
        tripId: string,
        incomingSeq: number,
    ): Promise<boolean> {
        const verKey = this.buildTripAvailabilityVersionKey(tripId);
        try {
            const currentRaw = await this.cacheService.get(verKey);
            const currentSeq = currentRaw ? Number(currentRaw) : 0;

            if (Number.isFinite(currentSeq) && incomingSeq <= currentSeq) {
                this.availabilityMetrics.staleEventsIgnored++;
                return false;
            }

            // نحتفظ برقم الإصدار لمدة 24 ساعة في Redis
            await this.cacheService.set(verKey, String(incomingSeq), 86_400);
            return true;
        } catch (err) {
            this.metrics.degradedFallbacks++;
            this.logger.warn(
                `[DEGRADED] Failed updating availability version for trip ${tripId}: ${(err as Error).message}`,
            );
            return false;
        }
    }

    /**
     * يبني مفتاح كاش مؤرخ بإصدارات كل الرحلات المطلوبة في البحث.
     * عند تغير أي seq لأي رحلة، يتغير اسم المفتاح تلقائياً دون حذف القديم.
     */
    async buildVersionedAvailabilityKey(params: {
        originStationId: string;
        destinationStationId: string;
        date: string;
        tripIds: string[];
    }): Promise<string> {
        const sortedIds = [...params.tripIds].sort();
        const versionPairs = await Promise.all(
            sortedIds.map(async (tid) => {
                const raw = await this.cacheService.get(
                    this.buildTripAvailabilityVersionKey(tid),
                );
                const ver = raw ? Number(raw) : 0;
                return `${tid}@v${ver}`;
            }),
        );
        this.availabilityMetrics.versionedReads++;
        return `avail:v2:${params.originStationId}:${params.destinationStationId}:${params.date}:${versionPairs.join(',')}`;
    }

    buildAvailabilityKey(params: {
        originStationId: string;
        destinationStationId: string;
        date: string;
        tripIds: string[];
    }): string {
        const tripIdsHash = [...params.tripIds].sort().join(',');
        return `avail:v1:${params.originStationId}:${params.destinationStationId}:${params.date}:${tripIdsHash}`;
    }

    buildAvailabilityEpochKey(date: string): string {
        return `avail:epoch:${date}`;
    }
}