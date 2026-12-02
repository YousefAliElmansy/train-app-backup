import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { SweepExpiredHoldsUseCase } from '../use-cases/sweep-expired-holds.use-case';

const SWEEP_INTERVAL_MS = 5_000;

@Injectable()
export class HoldExpiryService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(HoldExpiryService.name);
    private timer: NodeJS.Timeout | null = null;
    private isSweeping = false;

    constructor(private readonly sweepUseCase: SweepExpiredHoldsUseCase) { }

    onModuleInit(): void {
        this.timer = setInterval(() => {
            void this.runTick();
        }, SWEEP_INTERVAL_MS);
        this.timer.unref();
    }

    onModuleDestroy(): void {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }

    async runTick(): Promise<void> {
        if (this.isSweeping) return;
        this.isSweeping = true;

        try {
            const releasedCount = await this.sweepUseCase.execute();
            if (releasedCount > 0) {
                this.logger.log(`Swept and expired ${releasedCount} timed-out holds`);
            }
        } catch (err) {
            this.logger.error('Failed to sweep expired holds', err instanceof Error ? err.stack : String(err));
        } finally {
            this.isSweeping = false;
        }
    }
}