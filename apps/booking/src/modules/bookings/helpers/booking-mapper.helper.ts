import { Injectable } from '@nestjs/common';
import { Booking } from '../entities/booking.entity';

@Injectable()
export class BookingMapperHelper {
    toResponse(booking: Booking, serverNow = new Date()) {
        const sortedPassengers = [...(booking.passengers ?? [])].sort(
            (a, b) => a.passengerIndex - b.passengerIndex,
        );
        const passengerByIndex = new Map(
            sortedPassengers.map((p) => [p.passengerIndex, p]),
        );

        const sortedLegs = [...(booking.legs ?? [])].sort(
            (a, b) => a.legIndex - b.legIndex,
        );

        return {
            booking_id: booking.id,
            booking_reference: booking.bookingReference,
            status: booking.status,
            hold_id: booking.holdId ?? '',
            server_now: serverNow.toISOString(),
            expires_at: booking.expiresAt ? booking.expiresAt.toISOString() : '',
            terms_accepted: Boolean(booking.termsAcceptedAt),
            terms_accepted_at: booking.termsAcceptedAt ? booking.termsAcceptedAt.toISOString() : '',
            terms_version: booking.termsVersion ?? '',
            payment_id: booking.paymentId ?? '',
            provider_intent_id: booking.providerIntentId ?? '',
            checkout_url: booking.checkoutUrl ?? '',
            pricing: {
                base_fare_piasters: booking.baseFarePiasters ?? 0,
                booking_fee_piasters: booking.bookingFeePiasters ?? 0,
                total_piasters: booking.totalPiasters ?? 0,
                currency: booking.currency ?? 'EGP',
            },
            passengers: sortedPassengers.map((p) => ({
                passenger_index: p.passengerIndex,
                saved_passenger_id: p.savedPassengerId,
                full_name: `${p.firstName} ${p.lastName}`.trim(),
                masked_national_id: p.maskedNationalId,
                is_self: p.isSelf,
            })),
            legs: sortedLegs.map((leg) => ({
                leg_id: leg.id,
                leg_index: leg.legIndex,
                trip_id: leg.tripId,
                train_number: leg.trainNumber,
                train_type: leg.trainType,
                origin_station_id: leg.originStationId,
                origin_station_name: leg.originStationName,
                destination_station_id: leg.destinationStationId,
                destination_station_name: leg.destinationStationName,
                departure_date: leg.departureDate,
                departure_time: leg.departureTime,
                arrival_time: leg.arrivalTime,
                class_code: leg.classCode,
                class_name: leg.className,
                unit_price_piasters: leg.unitPricePiasters,
                seating_tier: leg.seatingTier,
                split_notice: leg.splitNotice
                    ? {
                        code: leg.splitNotice.code,
                        message_ar: leg.splitNotice.messageAr,
                        message_en: leg.splitNotice.messageEn,
                    }
                    : undefined,
                seats: [...(leg.seats ?? [])]
                    .sort((a, b) => a.passengerIndex - b.passengerIndex)
                    .map((s) => {
                        const pax = passengerByIndex.get(s.passengerIndex);
                        return {
                            passenger_index: s.passengerIndex,
                            passenger_name: pax ? `${pax.firstName} ${pax.lastName}`.trim() : '',
                            masked_national_id: pax?.maskedNationalId ?? '',
                            seat_id: s.seatId,
                            coach_no: s.coachNo,
                            seat_no: s.seatNo,
                            class_code: s.classCode,
                            unit_price_piasters: s.unitPricePiasters,
                        };
                    }),
            })),
        };
    }
}