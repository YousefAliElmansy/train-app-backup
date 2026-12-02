export type CancellationRefusalReason =
    | 'CANCELLATION_WINDOW_CLOSED'
    | 'ALREADY_DEPARTED';

export type RefundOutcomeCode =
    | 'FULL_100'
    | 'PARTIAL_50'
    | 'REFUSED';

export interface RefundPolicyInput {
    /** Ticket fare in piastres (fee is never part of refund per BR-45) */
    farePiasters: number;
    /** Scheduled boarding timestamp at the passenger's boarding station */
    boardingAt: Date | string | number;
    /** Current reference instant (injected for deterministic testing) */
    now: Date | string | number;
    /** Delay at boarding station in minutes (0 in Sprint 4, fed in Sprint 5) */
    delayMinutes?: number;
    /** Whether ENR cancelled the trip (false in Sprint 4, fed in Sprint 5) */
    tripCancelled?: boolean;
}

export interface RefundPolicyDecision {
    allowed: boolean;
    outcomeCode: RefundOutcomeCode;
    refundPercent: 0 | 50 | 100;
    refundAmountPiasters: number;
    retainedFarePiasters: number;
    secondsUntilBoarding: number;
    refusalReason?: CancellationRefusalReason;
}

function toEpochMs(value: Date | string | number): number {
    if (typeof value === 'number') return value;
    if (value instanceof Date) return value.getTime();
    const parsed = Date.parse(value);
    if (Number.isNaN(parsed)) {
        throw new Error(`Invalid timestamp value: ${String(value)}`);
    }
    return parsed;
}

/**
 * Pure cancellation & refund policy (BOOK-4, BR-42, BR-45, BR-49).
 * Uses pure elapsed milliseconds/seconds between absolute instants (DST-safe).
 * Half-up rounding in piastres: floor((amount * percent + 50) / 100).
 */
export function evaluateCancellationRefundPolicy(
    input: RefundPolicyInput,
): RefundPolicyDecision {
    const farePiasters = Math.max(0, Math.trunc(input.farePiasters));
    const boardingMs = toEpochMs(input.boardingAt);
    const nowMs = toEpochMs(input.now);
    const delayMinutes = Math.max(0, Math.trunc(input.delayMinutes ?? 0));
    const tripCancelled = Boolean(input.tripCancelled);

    const effectiveBoardingMs = boardingMs + delayMinutes * 60_000;
    const secondsUntilBoarding = Math.floor((effectiveBoardingMs - nowMs) / 1000);

    // Sprint 5 hooks: trip cancelled or delay >= 60 minutes unlocks 100% fare refund
    if (tripCancelled || delayMinutes >= 60) {
        if (!tripCancelled && secondsUntilBoarding < 0) {
            return {
                allowed: false,
                outcomeCode: 'REFUSED',
                refundPercent: 0,
                refundAmountPiasters: 0,
                retainedFarePiasters: farePiasters,
                secondsUntilBoarding,
                refusalReason: 'ALREADY_DEPARTED',
            };
        }

        return {
            allowed: true,
            outcomeCode: 'FULL_100',
            refundPercent: 100,
            refundAmountPiasters: farePiasters,
            retainedFarePiasters: 0,
            secondsUntilBoarding,
        };
    }

    if (secondsUntilBoarding < 0) {
        return {
            allowed: false,
            outcomeCode: 'REFUSED',
            refundPercent: 0,
            refundAmountPiasters: 0,
            retainedFarePiasters: farePiasters,
            secondsUntilBoarding,
            refusalReason: 'ALREADY_DEPARTED',
        };
    }

    const twentyFourHoursSec = 24 * 3600;
    const twoHoursSec = 2 * 3600;

    if (secondsUntilBoarding >= twentyFourHoursSec) {
        return {
            allowed: true,
            outcomeCode: 'FULL_100',
            refundPercent: 100,
            refundAmountPiasters: farePiasters,
            retainedFarePiasters: 0,
            secondsUntilBoarding,
        };
    }

    if (secondsUntilBoarding >= twoHoursSec) {
        const refundAmountPiasters = Math.floor((farePiasters * 50 + 50) / 100);
        return {
            allowed: true,
            outcomeCode: 'PARTIAL_50',
            refundPercent: 50,
            refundAmountPiasters,
            retainedFarePiasters: Math.max(0, farePiasters - refundAmountPiasters),
            secondsUntilBoarding,
        };
    }

    return {
        allowed: false,
        outcomeCode: 'REFUSED',
        refundPercent: 0,
        refundAmountPiasters: 0,
        retainedFarePiasters: farePiasters,
        secondsUntilBoarding,
        refusalReason: 'CANCELLATION_WINDOW_CLOSED',
    };
}