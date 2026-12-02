import { Injectable, Logger } from '@nestjs/common';
import { ErrorCode } from '@app/common';
import { throwRpcError } from './payment-error.helper';

@Injectable()
export class StripeCircuitBreakerHelper {
    private readonly logger = new Logger(StripeCircuitBreakerHelper.name);

    private failureCount = 0;
    private openUntil = 0;

    private readonly failureThreshold = 5;
    private readonly cooldownMs = 15_000;
    private readonly defaultTimeoutMs = 4_000;

    async execute<T>(
        operationName: string,
        fn: () => Promise<T>,
        timeoutMs: number = this.defaultTimeoutMs,
    ): Promise<T> {
        const now = Date.now();
        if (this.openUntil > now) {
            this.logger.warn(`Stripe circuit open during [${operationName}]; failing fast.`);
            throwRpcError(
                ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE,
                'Payment provider is temporarily unavailable; please retry.',
                { retryable: true },
            );
        }

        try {
            const result = await this.withTimeout(fn(), timeoutMs);
            this.onSuccess();
            return result;
        } catch (err: any) {
            const isTimeout = err?.message === 'STRIPE_CALL_TIMEOUT';
            this.onFailure(operationName, err);

            if (isTimeout) {
                throwRpcError(
                    ErrorCode.UPSTREAM_TIMEOUT,
                    'Payment provider request timed out; please retry.',
                    { retryable: true },
                );
            }

            throwRpcError(
                ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE,
                'Payment provider encountered an error; please retry.',
                { retryable: true },
            );
        }
    }

    private async withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
        let timer: NodeJS.Timeout | undefined;
        const timeoutPromise = new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('STRIPE_CALL_TIMEOUT')), timeoutMs);
        });

        try {
            return await Promise.race([promise, timeoutPromise]);
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    private onSuccess(): void {
        this.failureCount = 0;
        this.openUntil = 0;
    }

    private onFailure(operationName: string, err: unknown): void {
        this.failureCount += 1;
        const reason = err instanceof Error ? err.message : 'UNKNOWN_ERROR';
        this.logger.warn(
            `Stripe call [${operationName}] failed (failures=${this.failureCount}): ${reason}`,
        );

        if (this.failureCount >= this.failureThreshold) {
            this.openUntil = Date.now() + this.cooldownMs;
            this.failureCount = 0;
            this.logger.error(
                `Stripe circuit opened for [${operationName}] for ${this.cooldownMs}ms.`,
            );
        }
    }
}