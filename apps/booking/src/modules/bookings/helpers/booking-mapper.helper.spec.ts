import { Booking, BookingStatus } from '../entities/booking.entity';
import { BookingMapperHelper } from './booking-mapper.helper';

describe('BookingMapperHelper', () => {
    let helper: BookingMapperHelper;

    beforeEach(() => {
        helper = new BookingMapperHelper();
    });

    describe('toResponse', () => {
        it('should map a full booking with sorted passengers, legs, seats, pricing, and split_notice', () => {
            const serverNow = new Date('2026-12-02T14:00:00.000Z');
            const expiresAt = new Date('2026-12-02T14:15:00.000Z');
            const termsAcceptedAt = new Date('2026-12-02T14:01:00.000Z');

            const booking = {
                id: 'booking-1',
                bookingReference: 'ENR-12345678',
                status: BookingStatus.AWAITING_PAYMENT,
                holdId: 'hold-1',
                expiresAt,
                termsAcceptedAt,
                termsVersion: 'v1.0',
                paymentId: 'pay-1',
                providerIntentId: 'pi_test_123',
                checkoutUrl: 'stripe://payment-intent/pi_test_123',
                baseFarePiasters: 24000,
                bookingFeePiasters: 1680,
                totalPiasters: 25680,
                currency: 'EGP',
                passengers: [
                    {
                        passengerIndex: 1,
                        savedPassengerId: 'pax-saved-2',
                        firstName: 'Mohamed',
                        lastName: 'Abdo',
                        maskedNationalId: '3010720*****20',
                        isSelf: false,
                    },
                    {
                        passengerIndex: 0,
                        savedPassengerId: 'pax-saved-1',
                        firstName: 'Yousef',
                        lastName: 'Elmansy',
                        maskedNationalId: '3010101*****67',
                        isSelf: true,
                    },
                ],
                legs: [
                    {
                        id: 'leg-2',
                        legIndex: 1,
                        tripId: 'trip-906',
                        trainNumber: '906',
                        trainType: 'VIP',
                        originStationId: 'stn-sdg',
                        originStationName: 'محطة سيدي جابر',
                        destinationStationId: 'stn-cai',
                        destinationStationName: 'محطة رمسيس',
                        departureDate: '2026-12-16',
                        departureTime: '15:00',
                        arrivalTime: '17:30',
                        classCode: 'FIRST_AC',
                        className: 'أولى مكيفة',
                        unitPricePiasters: 15000,
                        seatingTier: 'SPLIT',
                        splitNotice: {
                            code: 'SPLIT_COACH',
                            messageAr: 'مقاعد في عربات مختلفة',
                            messageEn: 'Seats in different coaches',
                        },
                        seats: [
                            {
                                passengerIndex: 1,
                                seatId: 'seat-2',
                                coachNo: 5,
                                seatNo: '10',
                                classCode: 'FIRST_AC',
                                unitPricePiasters: 15000,
                            },
                            {
                                passengerIndex: 0,
                                seatId: 'seat-1',
                                coachNo: 4,
                                seatNo: '9',
                                classCode: 'FIRST_AC',
                                unitPricePiasters: 15000,
                            },
                        ],
                    },
                    {
                        id: 'leg-1',
                        legIndex: 0,
                        tripId: 'trip-905',
                        trainNumber: '905',
                        trainType: 'TALGO',
                        originStationId: 'stn-cai',
                        originStationName: 'محطة رمسيس',
                        destinationStationId: 'stn-sdg',
                        destinationStationName: 'محطة سيدي جابر',
                        departureDate: '2026-12-15',
                        departureTime: '08:00',
                        arrivalTime: '10:35',
                        classCode: 'SECOND_AC',
                        className: 'ثانية مكيفة',
                        unitPricePiasters: 12000,
                        seatingTier: 'SIDE_BY_SIDE',
                        splitNotice: null,
                        seats: [
                            {
                                passengerIndex: 99,
                                seatId: 'seat-unmatched',
                                coachNo: 1,
                                seatNo: '1',
                                classCode: 'SECOND_AC',
                                unitPricePiasters: 12000,
                            },
                        ],
                    },
                ],
            } as unknown as Booking;

            const result = helper.toResponse(booking, serverNow);

            expect(result).toEqual({
                booking_id: 'booking-1',
                booking_reference: 'ENR-12345678',
                status: BookingStatus.AWAITING_PAYMENT,
                hold_id: 'hold-1',
                server_now: '2026-12-02T14:00:00.000Z',
                expires_at: '2026-12-02T14:15:00.000Z',
                terms_accepted: true,
                terms_accepted_at: '2026-12-02T14:01:00.000Z',
                terms_version: 'v1.0',
                payment_id: 'pay-1',
                provider_intent_id: 'pi_test_123',
                checkout_url: 'stripe://payment-intent/pi_test_123',
                pricing: {
                    base_fare_piasters: 24000,
                    booking_fee_piasters: 1680,
                    total_piasters: 25680,
                    currency: 'EGP',
                },
                passengers: [
                    {
                        passenger_index: 0,
                        saved_passenger_id: 'pax-saved-1',
                        full_name: 'Yousef Elmansy',
                        masked_national_id: '3010101*****67',
                        is_self: true,
                    },
                    {
                        passenger_index: 1,
                        saved_passenger_id: 'pax-saved-2',
                        full_name: 'Mohamed Abdo',
                        masked_national_id: '3010720*****20',
                        is_self: false,
                    },
                ],
                legs: [
                    {
                        leg_id: 'leg-1',
                        leg_index: 0,
                        trip_id: 'trip-905',
                        train_number: '905',
                        train_type: 'TALGO',
                        origin_station_id: 'stn-cai',
                        origin_station_name: 'محطة رمسيس',
                        destination_station_id: 'stn-sdg',
                        destination_station_name: 'محطة سيدي جابر',
                        departure_date: '2026-12-15',
                        departure_time: '08:00',
                        arrival_time: '10:35',
                        class_code: 'SECOND_AC',
                        class_name: 'ثانية مكيفة',
                        unit_price_piasters: 12000,
                        seating_tier: 'SIDE_BY_SIDE',
                        split_notice: undefined,
                        seats: [
                            {
                                passenger_index: 99,
                                passenger_name: '',
                                masked_national_id: '',
                                seat_id: 'seat-unmatched',
                                coach_no: 1,
                                seat_no: '1',
                                class_code: 'SECOND_AC',
                                unit_price_piasters: 12000,
                            },
                        ],
                    },
                    {
                        leg_id: 'leg-2',
                        leg_index: 1,
                        trip_id: 'trip-906',
                        train_number: '906',
                        train_type: 'VIP',
                        origin_station_id: 'stn-sdg',
                        origin_station_name: 'محطة سيدي جابر',
                        destination_station_id: 'stn-cai',
                        destination_station_name: 'محطة رمسيس',
                        departure_date: '2026-12-16',
                        departure_time: '15:00',
                        arrival_time: '17:30',
                        class_code: 'FIRST_AC',
                        class_name: 'أولى مكيفة',
                        unit_price_piasters: 15000,
                        seating_tier: 'SPLIT',
                        split_notice: {
                            code: 'SPLIT_COACH',
                            message_ar: 'مقاعد في عربات مختلفة',
                            message_en: 'Seats in different coaches',
                        },
                        seats: [
                            {
                                passenger_index: 0,
                                passenger_name: 'Yousef Elmansy',
                                masked_national_id: '3010101*****67',
                                seat_id: 'seat-1',
                                coach_no: 4,
                                seat_no: '9',
                                class_code: 'FIRST_AC',
                                unit_price_piasters: 15000,
                            },
                            {
                                passenger_index: 1,
                                passenger_name: 'Mohamed Abdo',
                                masked_national_id: '3010720*****20',
                                seat_id: 'seat-2',
                                coach_no: 5,
                                seat_no: '10',
                                class_code: 'FIRST_AC',
                                unit_price_piasters: 15000,
                            },
                        ],
                    },
                ],
            });
        });

        it('should apply safe defaults when optional fields, dates, and nested arrays are empty or missing', () => {
            const booking = {
                id: 'booking-minimal',
                bookingReference: 'ENR-00000001',
                status: BookingStatus.DRAFT_INITIATED,
            } as unknown as Booking;

            const result = helper.toResponse(booking);

            expect(result.hold_id).toBe('');
            expect(result.expires_at).toBe('');
            expect(result.terms_accepted).toBe(false);
            expect(result.terms_accepted_at).toBe('');
            expect(result.terms_version).toBe('');
            expect(result.payment_id).toBe('');
            expect(result.provider_intent_id).toBe('');
            expect(result.checkout_url).toBe('');
            expect(result.pricing).toEqual({
                base_fare_piasters: 0,
                booking_fee_piasters: 0,
                total_piasters: 0,
                currency: 'EGP',
            });
            expect(result.passengers).toEqual([]);
            expect(result.legs).toEqual([]);
            expect(new Date(result.server_now).toString()).not.toBe('Invalid Date');
        });
    });
});