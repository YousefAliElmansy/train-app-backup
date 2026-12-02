import { RpcException } from '@nestjs/microservices';
import { ErrorCode } from '@app/common';
import { StripeCircuitBreakerHelper } from './stripe-circuit-breaker.helper';

interface RpcErrorPayload {
    code: string;
    message: string;
    details?: Record<string, unknown>;
}

describe('StripeCircuitBreakerHelper', () => {
    let breaker: StripeCircuitBreakerHelper;

    const parseRpcError = async (fn: () => Promise<unknown>): Promise<RpcErrorPayload> => {
        try {
            await fn();
        } catch (err: unknown) {
            expect(err).toBeInstanceOf(RpcException);
            return JSON.parse((err as RpcException).getError() as string) as RpcErrorPayload;
        }
        throw new Error('Expected promise to reject with RpcException');
    };

    beforeEach(() => {
        breaker = new StripeCircuitBreakerHelper();
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('should return operation result and reset failure count on success', async () => {
        // Cause 3 failures first
        for (let i = 0; i < 3; i++) {
            await expect(
                breaker.execute('customers.create', async () => {
                    throw new Error('stripe_500');
                }),
            ).rejects.toThrow(RpcException);
        }

        // Succeed once -> resets failureCount
        const ok = await breaker.execute('customers.create', async () => 'ok_result');
        expect(ok).toBe('ok_result');

        // 4 more failures should NOT open the circuit because count reset to 0
        for (let i = 0; i < 4; i++) {
            const payload = await parseRpcError(() =>
                breaker.execute('customers.create', async () => {
                    throw new Error('stripe_502');
                }),
            );
            expect(payload.code).toBe(ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE);
        }

        // Still closed (not failing fast yet)
        const nextOk = await breaker.execute('customers.create', async () => 'still_closed');
        expect(nextOk).toBe('still_closed');
    });

    it('should throw PAYMENT_PROVIDER_UNAVAILABLE when underlying call fails', async () => {
        const payload = await parseRpcError(() =>
            breaker.execute('paymentIntents.cancel', async () => {
                throw new Error('card_declined_or_network');
            }),
        );

        expect(payload).toEqual({
            code: ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE,
            message: 'Payment provider encountered an error; please retry.',
            details: { retryable: true },
        });
    });

    it('should throw UPSTREAM_TIMEOUT when underlying call exceeds timeoutMs', async () => {
        jest.useFakeTimers();

        const pendingPromise = breaker.execute(
            'setupIntents.retrieve',
            () => new Promise<string>(() => { }),
            1000,
        );

        const assertionPromise = parseRpcError(() => pendingPromise);
        await jest.advanceTimersByTimeAsync(1000);

        const payload = await assertionPromise;
        expect(payload).toEqual({
            code: ErrorCode.UPSTREAM_TIMEOUT,
            message: 'Payment provider request timed out; please retry.',
            details: { retryable: true },
        });
    });

    it('should open circuit after 5 consecutive failures, fail fast during 15s cooldown, and recover after cooldown', async () => {
        jest.useFakeTimers().setSystemTime(new Date('2026-12-02T16:00:00.000Z'));

        const fnSpy = jest.fn().mockRejectedValue(new Error('down'));

        for (let i = 0; i < 5; i++) {
            await expect(breaker.execute('customers.create', fnSpy)).rejects.toThrow(RpcException);
        }
        expect(fnSpy).toHaveBeenCalledTimes(5);

        // Circuit is now open for 15,000ms -> should fail fast without invoking fnSpy
        const fastFailPayload = await parseRpcError(() => breaker.execute('customers.create', fnSpy));
        expect(fnSpy).toHaveBeenCalledTimes(5);
        expect(fastFailPayload).toEqual({
            code: ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE,
            message: 'Payment provider is temporarily unavailable; please retry.',
            details: { retryable: true },
        });

        // Advance 14,999ms -> still open
        await jest.advanceTimersByTimeAsync(14_999);
        await expect(breaker.execute('customers.create', fnSpy)).rejects.toThrow(RpcException);
        expect(fnSpy).toHaveBeenCalledTimes(5);

        // Advance 1ms more (total 15,000ms) -> cooldown expired, circuit allows call again
        await jest.advanceTimersByTimeAsync(1);
        fnSpy.mockResolvedValueOnce('recovered');
        const recovered = await breaker.execute('customers.create', fnSpy);
        expect(fnSpy).toHaveBeenCalledTimes(6);
        expect(recovered).toBe('recovered');
    });
});