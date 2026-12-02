import { Injectable } from '@nestjs/common';

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
const FIVE_MINUTES_MS = 5 * 60 * 1000;

@Injectable()
export class HoldWindowPolicy {
    computeSalesCloseAt(originDepartsAt: Date | null): Date | null {
        if (!originDepartsAt) return null;
        return new Date(originDepartsAt.getTime() - FIFTEEN_MINUTES_MS);
    }

    isSalesClosed(now: Date, originDepartsAt: Date | null): boolean {
        const closeAt = this.computeSalesCloseAt(originDepartsAt);
        return closeAt !== null && now.getTime() >= closeAt.getTime();
    }

    computeInitialExpiresAt(now: Date, departureTimes: Array<Date | null>): Date {
        let earliestDeadline = now.getTime() + FIFTEEN_MINUTES_MS;

        for (const departsAt of departureTimes) {
            const closeAt = this.computeSalesCloseAt(departsAt);
            if (closeAt && closeAt.getTime() < earliestDeadline) {
                earliestDeadline = closeAt.getTime();
            }
        }

        return new Date(earliestDeadline);
    }

    computeExtendedExpiresAt(currentExpiresAt: Date, departureTimes: Array<Date | null>): Date {
        let extendedDeadline = currentExpiresAt.getTime() + FIVE_MINUTES_MS;

        for (const departsAt of departureTimes) {
            const closeAt = this.computeSalesCloseAt(departsAt);
            if (closeAt && closeAt.getTime() < extendedDeadline) {
                extendedDeadline = closeAt.getTime();
            }
        }

        return new Date(extendedDeadline);
    }
}