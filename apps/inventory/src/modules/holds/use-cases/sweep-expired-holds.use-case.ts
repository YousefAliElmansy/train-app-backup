import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { HoldsRepository } from '../repositories/holds.repository';
import { HoldOutboxHelper } from '../helpers/hold-outbox.helper';

const SWEEP_BATCH_SIZE = 500;
const MAX_BATCHES_PER_TICK = 25; // Up to 12,500 holds per tick (exceeds 10k/min SLA)

@Injectable()
export class SweepExpiredHoldsUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly holdsRepo: HoldsRepository,
        private readonly outboxHelper: HoldOutboxHelper,
    ) { }

    async execute(): Promise<number> {
        let totalReleased = 0;

        for (let batch = 0; batch < MAX_BATCHES_PER_TICK; batch++) {
            const count = await this.processSingleBatch();
            totalReleased += count;

            if (count < SWEEP_BATCH_SIZE) {
                break;
            }
        }

        return totalReleased;
    }

    private async processSingleBatch(): Promise<number> {
        return this.dataSource.transaction(async (em) => {
            const claimed = await this.holdsRepo.claimExpiredHoldsBatch(em, SWEEP_BATCH_SIZE);
            if (claimed.length === 0) return 0;

            await this.outboxHelper.emitHoldsReleasedBatch(
                em,
                claimed.map((c) => ({
                    holdId: c.holdId,
                    travellerId: c.travellerId,
                    tripIds: c.tripIds,
                    reason: 'TTL_EXPIRED',
                })),
            );

            return claimed.length;
        });
    }
}