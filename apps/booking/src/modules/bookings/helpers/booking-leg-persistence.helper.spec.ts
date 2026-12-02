import { EntityManager } from 'typeorm';
import { BookingLeg } from '../entities/booking-leg.entity';
import { BookingSeatAssignment } from '../entities/booking-seat-assignment.entity';
import { TripSnapshot } from './booking-draft-persistence.helper';
import { BookingLegPersistenceHelper } from './booking-leg-persistence.helper';

describe('BookingLegPersistenceHelper', () => {
    let helper: BookingLegPersistenceHelper;
    let entityManagerMock: {
        create: jest.Mock;
        save: jest.Mock;
    };

    const buildTripSnapshot = (overrides: Partial<TripSnapshot> = {}): TripSnapshot => ({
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
        ...overrides,
    });

    beforeEach(() => {
        entityManagerMock = {
            create: jest.fn((_entity, dto) => dto),
            save: jest.fn().mockResolvedValue({}),
        };

        helper = new BookingLegPersistenceHelper();
    });

    describe('persistLegsAndSeats', () => {
        it('should persist leg with default SIDE_BY_SIDE tier, null splitNotice, and mapped seat assignments', async () => {
            const snap = buildTripSnapshot({ unitPricePiasters: 12000 });
            const holdLegs = [
                {
                    seats: [
                        {
                            passenger_index: '0',
                            seat_id: 'seat-1',
                            coach_no: '3',
                            seat_no: '2',
                            class_code: 'SECOND_AC',
                        },
                    ],
                },
            ];

            await helper.persistLegsAndSeats(entityManagerMock as unknown as EntityManager, {
                bookingId: 'booking-1',
                tripSnapshots: [snap],
                holdLegs,
            });

            expect(entityManagerMock.create).toHaveBeenCalledWith(
                BookingLeg,
                expect.objectContaining({
                    bookingId: 'booking-1',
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
                }),
            );

            expect(entityManagerMock.create).toHaveBeenCalledWith(
                BookingSeatAssignment,
                expect.objectContaining({
                    legId: expect.any(String),
                    passengerIndex: 0,
                    seatId: 'seat-1',
                    coachNo: 3,
                    seatNo: '2',
                    classCode: 'SECOND_AC',
                    unitPricePiasters: 12000,
                }),
            );

            expect(entityManagerMock.save).toHaveBeenCalledTimes(2);
            expect(entityManagerMock.save).toHaveBeenNthCalledWith(
                1,
                BookingLeg,
                expect.any(Object),
            );
            expect(entityManagerMock.save).toHaveBeenNthCalledWith(
                2,
                BookingSeatAssignment,
                expect.arrayContaining([expect.objectContaining({ seatId: 'seat-1' })]),
            );
        });

        it('should persist custom seatingTier and splitNotice when provided in holdLeg', async () => {
            const snap = buildTripSnapshot();
            const holdLegs = [
                {
                    tier: 'WINDOW',
                    split_notice: {
                        code: 'SPLIT_COACH',
                        message_ar: 'تم توزيع المقاعد في عربتين مختلفتين',
                        message_en: 'Seats split across different coaches',
                    },
                    seats: [],
                },
            ];

            await helper.persistLegsAndSeats(entityManagerMock as unknown as EntityManager, {
                bookingId: 'booking-2',
                tripSnapshots: [snap],
                holdLegs,
            });

            expect(entityManagerMock.create).toHaveBeenCalledWith(
                BookingLeg,
                expect.objectContaining({
                    seatingTier: 'WINDOW',
                    splitNotice: {
                        code: 'SPLIT_COACH',
                        messageAr: 'تم توزيع المقاعد في عربتين مختلفتين',
                        messageEn: 'Seats split across different coaches',
                    },
                }),
            );

            expect(entityManagerMock.save).toHaveBeenCalledTimes(1);
            expect(entityManagerMock.save).toHaveBeenCalledWith(BookingLeg, expect.any(Object));
        });

        it('should handle multiple legs and missing corresponding holdLegs gracefully', async () => {
            const legs = [
                buildTripSnapshot({ tripId: 'trip-1', unitPricePiasters: 10000 }),
                buildTripSnapshot({ tripId: 'trip-2', unitPricePiasters: 15000 }),
            ];

            await helper.persistLegsAndSeats(entityManagerMock as unknown as EntityManager, {
                bookingId: 'booking-multi',
                tripSnapshots: legs,
                holdLegs: [],
            });

            expect(entityManagerMock.create).toHaveBeenCalledTimes(2);
            expect(entityManagerMock.create).toHaveBeenNthCalledWith(
                1,
                BookingLeg,
                expect.objectContaining({
                    legIndex: 0,
                    tripId: 'trip-1',
                    seatingTier: 'SIDE_BY_SIDE',
                    splitNotice: null,
                }),
            );
            expect(entityManagerMock.create).toHaveBeenNthCalledWith(
                2,
                BookingLeg,
                expect.objectContaining({
                    legIndex: 1,
                    tripId: 'trip-2',
                    seatingTier: 'SIDE_BY_SIDE',
                    splitNotice: null,
                }),
            );
            expect(entityManagerMock.save).toHaveBeenCalledTimes(2);
        });
    });
});