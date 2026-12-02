export interface BookingPriceBreakdown {
    baseFarePiasters: number;
    bookingFeePiasters: number;
    totalPiasters: number;
    currency: 'EGP';
}

export class FeeCalculatorUtil {
    private static readonly BOOKING_FEE_PERCENT = 7;


    static calculate(legUnitPricesPiasters: number[], passengerCount: number): BookingPriceBreakdown {
        if (!Number.isInteger(passengerCount) || passengerCount < 1 || passengerCount > 4) {
            throw new Error(`Invalid passenger count for pricing: ${passengerCount}`);
        }

        let baseFarePiasters = 0;
        for (const unitPrice of legUnitPricesPiasters) {
            if (!Number.isInteger(unitPrice) || unitPrice <= 0) {
                throw new Error(`Invalid integer unit price in piastres: ${unitPrice}`);
            }
            baseFarePiasters += unitPrice * passengerCount;
        }

        const bookingFeePiasters = Math.floor(
            (baseFarePiasters * FeeCalculatorUtil.BOOKING_FEE_PERCENT + 50) / 100,
        );
        const totalPiasters = baseFarePiasters + bookingFeePiasters;

        return {
            baseFarePiasters,
            bookingFeePiasters,
            totalPiasters,
            currency: 'EGP',
        };
    }
}