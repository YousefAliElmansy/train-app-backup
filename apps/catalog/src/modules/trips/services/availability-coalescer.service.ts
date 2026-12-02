import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { TripsCacheService } from '../trips-cache.service';

interface PendingTripUpdate {
    maxSeq: number;
    eventCount: number;
    firstSeenAt: number;
    timer: NodeJS.Timeout;
}

@Injectable()
export class AvailabilityCoalescerService implements OnModuleDestroy {
    private readonly logger = new Logger(AvailabilityCoalescerService.name);

    private readonly DEBOUNCE_MS = 1_500;
    private readonly MAX_WAIT_MS = 4_500;

    private readonly pending = new Map<string, PendingTripUpdate>();
    private readonly localMaxSeq = new Map<string, number>();

    constructor(private readonly tripsCache: TripsCacheService) { }


    enqueue(tripId: string, incomingSeq: number): boolean {
        if (!tripId || !Number.isFinite(incomingSeq) || incomingSeq <= 0) {
            return false;
        }

        const knownSeq = this.localMaxSeq.get(tripId) ?? 0;
        if (incomingSeq <= knownSeq) {
            this.tripsCache.recordStaleAvailabilityEvent();
            return false;
        }

        this.localMaxSeq.set(tripId, incomingSeq);
        const now = Date.now();
        const existing = this.pending.get(tripId);

        if (existing) {
            existing.maxSeq = Math.max(existing.maxSeq, incomingSeq);
            existing.eventCount += 1;

            const elapsed = now - existing.firstSeenAt;
            const remainingCap = Math.max(50, this.MAX_WAIT_MS - elapsed);
            const nextDelay = Math.min(this.DEBOUNCE_MS, remainingCap);

            clearTimeout(existing.timer);
            existing.timer = setTimeout(() => {
                void this.flush(tripId);
            }, nextDelay);
            existing.timer.unref();
            return true;
        }

        const timer = setTimeout(() => {
            void this.flush(tripId);
        }, this.DEBOUNCE_MS);
        timer.unref();

        this.pending.set(tripId, {
            maxSeq: incomingSeq,
            eventCount: 1,
            firstSeenAt: now,
            timer,
        });

        return true;
    }

    async flush(tripId: string): Promise<void> {
        const entry = this.pending.get(tripId);
        if (!entry) return;

        clearTimeout(entry.timer);
        this.pending.delete(tripId);

        try {
            await this.tripsCache.advanceTripAvailabilityVersion(
                tripId,
                entry.maxSeq,
            );
            this.tripsCache.recordCoalescedBatch(entry.eventCount);

            if (entry.eventCount > 1) {
                this.logger.debug(
                    `Coalesced ${entry.eventCount} availability events for trip ${tripId} -> v${entry.maxSeq}`,
                );
            }
        } catch (err) {
            this.logger.warn(
                `Failed flushing coalesced availability for trip ${tripId}: ${(err as Error).message}`,
            );
        }
    }

    async onModuleDestroy(): Promise<void> {
        const tripIds = Array.from(this.pending.keys());
        await Promise.all(tripIds.map((id) => this.flush(id)));
    }
}