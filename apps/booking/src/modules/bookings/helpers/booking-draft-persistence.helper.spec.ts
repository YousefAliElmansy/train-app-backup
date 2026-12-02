import { EntityManager } from 'typeorm';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { BookingPassenger } from '../entities/booking-passenger.entity';
import {
    BookingDraftPersistenceHelper,
    NormalizedPassenger,
    TripSnapshot,
} from './booking-draft-persistence.helper';
import { PassengerCryptoHelper } from './passenger-crypto.helper';
import { BookingSagaStepHelper } from './booking-saga-step.helper';
import { BookingLegPersistenceHelper } from './booking-leg-persistence.helper';
import { BookingOutboxHelper } from './booking-outbox.helper';

describe('BookingDraftPersistenceHelper', () => {
    let helper: BookingDraftPersistenceHelper;
    let entityManagerMock: {
        create: jest.Mock;
        save: jest.Mock;
        update: jest.Mock;
        findOne: jest.Mock;
    };
    let passengerCryptoMock: { protectNationalId: jest.Mock };
    let sagaStepHelperMock: {
        ensurePendingStep: jest.Mock;
        markStepCompleted: jest.Mock;
    };
    let legPersistenceHelperMock: { persistLegsAndSeats: jest.Mock };
    let outboxHelperMock: { enqueueEvent: jest.Mock };

    const samplePassengers: NormalizedPassenger[] = [
        {
            id: 'pax-1',
            firstName: 'Yousef',
            lastName: 'Elmansy',
            nationalId: '30101011234567',
            maskedNationalId: '3010101*****67',
            isSelf: true,
        },
        {
            id: 'pax-2',
            firstName: 'Mohamed',
            lastName: 'Abdo',
            nationalId: '30107201234520',
            maskedNationalId: '3010720*****20',
            isSelf: false,
        },
    ];

    const sampleTrips: TripSnapshot[] = [
        {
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
        },
    ];

    beforeEach(() => {
        entityManagerMock = {
            create: jest.fn((_entity, dto) => dto),
            save: jest.fn().mockResolvedValue({}),
            update: jest.fn().mockResolvedValue({ affected: 1 }),
            findOne: jest.fn().mockResolvedValue({ id: 'booking-1', status: BookingStatus.DRAFT }),
        };

        passengerCryptoMock = {
            protectNationalId: jest.fn((nid: string) => ({
                encrypted: `enc:${nid}`,
                fingerprint: `fp:${nid}`,
                masked: `${nid.slice(0, 7)}*****${nid.slice(-2)}`,
            })),
        };

        sagaStepHelperMock = {
            ensurePendingStep: jest.fn().mockResolvedValue(undefined),
            markStepCompleted: jest.fn().mockResolvedValue(undefined),
        };

        legPersistenceHelperMock = {
            persistLegsAndSeats: jest.fn().mockResolvedValue(undefined),
        };

        outboxHelperMock = {
            enqueueEvent: jest.fn().mockResolvedValue(undefined),
        };

        helper = new BookingDraftPersistenceHelper(
            passengerCryptoMock as unknown as PassengerCryptoHelper,
            sagaStepHelperMock as unknown as BookingSagaStepHelper,
            legPersistenceHelperMock as unknown as BookingLegPersistenceHelper,
            outboxHelperMock as unknown as BookingOutboxHelper,
        );
    });

    describe('persistInitialDraft', () => {
        it('should save DRAFT_INITIATED booking, protected passenger entities, and LOCK_PRICE pending step', async () => {
            const legsInput = [{ tripId: 'trip-905' }];

            await helper.persistInitialDraft(entityManagerMock as unknown as EntityManager, {
                bookingId: 'booking-1',
                bookingRef: 'ENR-12345678',
                travellerId: 'traveller-1',
                idempotencyKey: 'idem-1',
                passengers: samplePassengers,
                legsInput,
                language: 'ar',
            });

            expect(entityManagerMock.save).toHaveBeenCalledWith(
                Booking,
                expect.objectContaining({
                    id: 'booking-1',
                    bookingReference: 'ENR-12345678',
                    travellerId: 'traveller-1',
                    idempotencyKey: 'idem-1',
                    holdId: null,
                    status: BookingStatus.DRAFT_INITIATED,
                    currency: 'EGP',
                }),
            );

            expect(passengerCryptoMock.protectNationalId).toHaveBeenCalledTimes(2);
            expect(entityManagerMock.save).toHaveBeenCalledWith(
                BookingPassenger,
                expect.arrayContaining([
                    expect.objectContaining({
                        bookingId: 'booking-1',
                        passengerIndex: 0,
                        savedPassengerId: 'pax-1',
                        firstName: 'Yousef',
                        nationalIdEncrypted: 'enc:30101011234567',
                        nationalIdFp: 'fp:30101011234567',
                        isSelf: true,
                    }),
                    expect.objectContaining({
                        bookingId: 'booking-1',
                        passengerIndex: 1,
                        savedPassengerId: 'pax-2',
                        isSelf: false,
                    }),
                ]),
            );

            expect(sagaStepHelperMock.ensurePendingStep).toHaveBeenCalledWith(
                entityManagerMock,
                {
                    bookingId: 'booking-1',
                    stepName: 'LOCK_PRICE',
                    idempotencyKey: 'price:booking-1',
                    payload: { legs: legsInput, language: 'ar' },
                },
            );
        });
    });

    describe('persistPriceLocked', () => {
        it('should update booking to PRICE_LOCKED, complete LOCK_PRICE, and ensure HOLD_SEATS step', async () => {
            const legsInput = [{ tripId: 'trip-905' }];

            await helper.persistPriceLocked(entityManagerMock as unknown as EntityManager, {
                bookingId: 'booking-1',
                holdIdempotencyKey: 'hold-idem-1',
                legsInput,
                pricing: {
                    currency: 'EGP',
                    baseFarePiasters: 12000,
                    bookingFeePiasters: 840,
                    totalPiasters: 12840,
                },
            });

            expect(entityManagerMock.update).toHaveBeenCalledWith(
                Booking,
                { id: 'booking-1' },
                {
                    status: BookingStatus.PRICE_LOCKED,
                    currency: 'EGP',
                    baseFarePiasters: 12000,
                    bookingFeePiasters: 840,
                    totalPiasters: 12840,
                },
            );
            expect(sagaStepHelperMock.markStepCompleted).toHaveBeenCalledWith(
                entityManagerMock,
                'booking-1',
                'LOCK_PRICE',
            );
            expect(sagaStepHelperMock.ensurePendingStep).toHaveBeenCalledWith(
                entityManagerMock,
                {
                    bookingId: 'booking-1',
                    stepName: 'HOLD_SEATS',
                    idempotencyKey: 'hold-idem-1',
                    payload: { legs: legsInput },
                },
            );
        });
    });

    describe('finalizeDraftWithHold', () => {
        it('should update booking to DRAFT with hold & expiry, persist legs/seats, complete HOLD_SEATS, enqueue event, and return booking', async () => {
            const expiresAtIso = '2026-12-02T15:00:00.000Z';
            const holdOutcome = {
                hold_id: 'hold-100',
                expires_at: expiresAtIso,
                legs: [{ leg_index: 0, seats: [] }],
            };
            const hydratedBooking = {
                id: 'booking-1',
                status: BookingStatus.DRAFT,
                holdId: 'hold-100',
            };
            entityManagerMock.findOne.mockResolvedValueOnce(hydratedBooking);

            const result = await helper.finalizeDraftWithHold(
                entityManagerMock as unknown as EntityManager,
                {
                    bookingId: 'booking-1',
                    bookingRef: 'ENR-12345678',
                    travellerId: 'traveller-1',
                    totalPiasters: 12840,
                    holdOutcome,
                    tripSnapshots: sampleTrips,
                    correlationId: 'corr-123',
                },
            );

            expect(entityManagerMock.update).toHaveBeenCalledWith(
                Booking,
                { id: 'booking-1' },
                {
                    holdId: 'hold-100',
                    expiresAt: new Date(expiresAtIso),
                    status: BookingStatus.DRAFT,
                },
            );
            expect(legPersistenceHelperMock.persistLegsAndSeats).toHaveBeenCalledWith(
                entityManagerMock,
                {
                    bookingId: 'booking-1',
                    tripSnapshots: sampleTrips,
                    holdLegs: holdOutcome.legs,
                },
            );
            expect(sagaStepHelperMock.markStepCompleted).toHaveBeenCalledWith(
                entityManagerMock,
                'booking-1',
                'HOLD_SEATS',
            );
            expect(outboxHelperMock.enqueueEvent).toHaveBeenCalledWith(
                entityManagerMock,
                {
                    eventType: 'booking.draft.created',
                    aggregateId: 'booking-1',
                    correlationId: 'corr-123',
                    payload: {
                        bookingId: 'booking-1',
                        bookingReference: 'ENR-12345678',
                        travellerId: 'traveller-1',
                        holdId: 'hold-100',
                        totalPiasters: 12840,
                        expiresAt: expiresAtIso,
                    },
                },
            );
            expect(entityManagerMock.findOne).toHaveBeenCalledWith(Booking, {
                where: { id: 'booking-1' },
                relations: ['passengers', 'legs', 'legs.seats'],
            });
            expect(result).toBe(hydratedBooking);
        });

        it('should default holdLegs to empty array and generate correlationId when omitted', async () => {
            const holdOutcome = {
                hold_id: 'hold-200',
                expires_at: '2026-12-02T16:00:00.000Z',
            };

            await helper.finalizeDraftWithHold(entityManagerMock as unknown as EntityManager, {
                bookingId: 'booking-2',
                bookingRef: 'ENR-87654321',
                travellerId: 'traveller-2',
                totalPiasters: 5000,
                holdOutcome,
                tripSnapshots: sampleTrips,
            });

            expect(legPersistenceHelperMock.persistLegsAndSeats).toHaveBeenCalledWith(
                entityManagerMock,
                {
                    bookingId: 'booking-2',
                    tripSnapshots: sampleTrips,
                    holdLegs: [],
                },
            );
            expect(outboxHelperMock.enqueueEvent).toHaveBeenCalledWith(
                entityManagerMock,
                expect.objectContaining({
                    eventType: 'booking.draft.created',
                    aggregateId: 'booking-2',
                    correlationId: expect.any(String),
                }),
            );
        });
    });
});