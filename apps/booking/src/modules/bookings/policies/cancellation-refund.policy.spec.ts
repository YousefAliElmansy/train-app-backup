import { evaluateCancellationRefundPolicy, RefundPolicyInput } from "./refund.policy";


describe('evaluateCancellationRefundPolicy', () => {
    const baseBoardingMs = Date.parse('2026-12-15T08:00:00.000Z');

    const buildInput = (overrides: Partial<RefundPolicyInput> = {}): RefundPolicyInput => ({
        farePiasters: 12000,
        boardingAt: new Date(baseBoardingMs),
        now: new Date(baseBoardingMs - 48 * 3600 * 1000),
        delayMinutes: 0,
        tripCancelled: false,
        ...overrides,
    });

    describe('timestamp parsing and fare normalization', () => {
        it('should accept Date, ISO string, and epoch millisecond number inputs', () => {
            const fromDate = evaluateCancellationRefundPolicy({
                farePiasters: 10000,
                boardingAt: new Date(baseBoardingMs),
                now: new Date(baseBoardingMs - 24 * 3600 * 1000),
            });
            const fromIso = evaluateCancellationRefundPolicy({
                farePiasters: 10000,
                boardingAt: '2026-12-15T08:00:00.000Z',
                now: '2026-12-14T08:00:00.000Z',
            });
            const fromMs = evaluateCancellationRefundPolicy({
                farePiasters: 10000,
                boardingAt: baseBoardingMs,
                now: baseBoardingMs - 24 * 3600 * 1000,
            });

            expect(fromDate).toEqual(fromIso);
            expect(fromIso).toEqual(fromMs);
        });

        it('should throw when a timestamp string is invalid', () => {
            expect(() =>
                evaluateCancellationRefundPolicy(
                    buildInput({ boardingAt: 'not-a-valid-date' }),
                ),
            ).toThrow('Invalid timestamp value: not-a-valid-date');

            expect(() =>
                evaluateCancellationRefundPolicy(
                    buildInput({ now: 'invalid-now' }),
                ),
            ).toThrow('Invalid timestamp value: invalid-now');
        });

        it('should clamp negative or fractional fares to non-negative integer piastres', () => {
            const negativeRes = evaluateCancellationRefundPolicy(
                buildInput({
                    farePiasters: -500,
                    now: new Date(baseBoardingMs - 30 * 3600 * 1000),
                }),
            );
            expect(negativeRes.refundAmountPiasters).toBe(0);
            expect(negativeRes.retainedFarePiasters).toBe(0);

            const decimalRes = evaluateCancellationRefundPolicy(
                buildInput({
                    farePiasters: 12000.9,
                    now: new Date(baseBoardingMs - 30 * 3600 * 1000),
                }),
            );
            expect(decimalRes.refundAmountPiasters).toBe(12000);
        });
    });

    describe('time windows before boarding', () => {
        it('should return FULL_100 when boarding is at least 24 hours away', () => {
            const now = new Date(baseBoardingMs - 24 * 3600 * 1000);
            const decision = evaluateCancellationRefundPolicy(
                buildInput({ farePiasters: 12840, now }),
            );

            expect(decision).toEqual({
                allowed: true,
                outcomeCode: 'FULL_100',
                refundPercent: 100,
                refundAmountPiasters: 12840,
                retainedFarePiasters: 0,
                secondsUntilBoarding: 24 * 3600,
            });
        });

        it('should return PARTIAL_50 between 24 hours and 2 hours before boarding with half-up rounding', () => {
            const now = new Date(baseBoardingMs - 2 * 3600 * 1000);
            const decision = evaluateCancellationRefundPolicy(
                buildInput({ farePiasters: 12001, now }),
            );

            // (12001 * 50 + 50) / 100 = 6001.0 -> 6001
            expect(decision).toEqual({
                allowed: true,
                outcomeCode: 'PARTIAL_50',
                refundPercent: 50,
                refundAmountPiasters: 6001,
                retainedFarePiasters: 6000,
                secondsUntilBoarding: 2 * 3600,
            });
        });

        it('should refuse with CANCELLATION_WINDOW_CLOSED when less than 2 hours remain before boarding', () => {
            const now = new Date(baseBoardingMs - (2 * 3600 - 1) * 1000);
            const decision = evaluateCancellationRefundPolicy(
                buildInput({ farePiasters: 12000, now }),
            );

            expect(decision).toEqual({
                allowed: false,
                outcomeCode: 'REFUSED',
                refundPercent: 0,
                refundAmountPiasters: 0,
                retainedFarePiasters: 12000,
                secondsUntilBoarding: 2 * 3600 - 1,
                refusalReason: 'CANCELLATION_WINDOW_CLOSED',
            });
        });

        it('should refuse with ALREADY_DEPARTED when current time is past boarding time', () => {
            const now = new Date(baseBoardingMs + 1000);
            const decision = evaluateCancellationRefundPolicy(
                buildInput({ farePiasters: 12000, now }),
            );

            expect(decision).toEqual({
                allowed: false,
                outcomeCode: 'REFUSED',
                refundPercent: 0,
                refundAmountPiasters: 0,
                retainedFarePiasters: 12000,
                secondsUntilBoarding: -1,
                refusalReason: 'ALREADY_DEPARTED',
            });
        });
    });

    describe('Sprint 5 hooks (tripCancelled and delayMinutes)', () => {
        it('should return FULL_100 when tripCancelled is true even within 2 hours or after scheduled boarding', () => {
            const nowAfterBoarding = new Date(baseBoardingMs + 30 * 60 * 1000);
            const decision = evaluateCancellationRefundPolicy(
                buildInput({
                    farePiasters: 12000,
                    now: nowAfterBoarding,
                    tripCancelled: true,
                }),
            );

            expect(decision).toEqual({
                allowed: true,
                outcomeCode: 'FULL_100',
                refundPercent: 100,
                refundAmountPiasters: 12000,
                retainedFarePiasters: 0,
                secondsUntilBoarding: -30 * 60,
            });
        });

        it('should return FULL_100 when delayMinutes >= 60 and effective boarding is still in the future', () => {
            const now = new Date(baseBoardingMs - 30 * 60 * 1000);
            const decision = evaluateCancellationRefundPolicy(
                buildInput({
                    farePiasters: 12000,
                    now,
                    delayMinutes: 60,
                }),
            );

            // effectiveBoarding = baseBoarding + 60m; now = baseBoarding - 30m => +90m = +5400s
            expect(decision).toEqual({
                allowed: true,
                outcomeCode: 'FULL_100',
                refundPercent: 100,
                refundAmountPiasters: 12000,
                retainedFarePiasters: 0,
                secondsUntilBoarding: 90 * 60,
            });
        });

        it('should refuse with ALREADY_DEPARTED when delayMinutes >= 60 but effective boarding has already passed', () => {
            const now = new Date(baseBoardingMs + 120 * 60 * 1000);
            const decision = evaluateCancellationRefundPolicy(
                buildInput({
                    farePiasters: 12000,
                    now,
                    delayMinutes: 60,
                }),
            );

            // effectiveBoarding = baseBoarding + 60m; now = baseBoarding + 120m => -60m = -3600s
            expect(decision).toEqual({
                allowed: false,
                outcomeCode: 'REFUSED',
                refundPercent: 0,
                refundAmountPiasters: 0,
                retainedFarePiasters: 12000,
                secondsUntilBoarding: -60 * 60,
                refusalReason: 'ALREADY_DEPARTED',
            });
        });
    });
});