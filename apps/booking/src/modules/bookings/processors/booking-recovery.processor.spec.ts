import { Logger } from '@nestjs/common';
import { ClientGrpc } from '@nestjs/microservices';
import { DataSource, EntityManager } from 'typeorm';
import { of, throwError } from 'rxjs';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { BookingPassenger } from '../entities/booking-passenger.entity';
import { BookingSagaStep, SagaStepStatus } from '../entities/booking-saga-step.entity';
import { PassengerCryptoHelper } from '../helpers/passenger-crypto.helper';
import { BookingSagaOrchestratorHelper } from '../helpers/booking-saga-orchestrator.helper';
import { FeeCalculatorUtil } from '../../../common/utils/fee-calculator.util';
import { BookingRecoveryProcessor } from './booking-recovery.processor';

describe('BookingRecoveryProcessor', () => {
    let processor: BookingRecoveryProcessor;
    let selectQbMock: {
        setLock: jest.Mock;
        setOnLocked: jest.Mock;
        where: jest.Mock;
        andWhere: jest.Mock;
        limit: jest.Mock;
        getMany: jest.Mock;
    };
    let txEntityManagerMock: { update: jest.Mock };
    let bookingRepoMock: {
        findOne: jest.Mock;
        update: jest.Mock;
    };
    let passengerRepoMock: { find: jest.Mock };
    let sagaStepRepoMock: {
        findOne: jest.Mock;
        update: jest.Mock;
    };
    let dataSourceMock: {
        transaction: jest.Mock;
        getRepository: jest.Mock;
    };
    let catalogServiceMock: { GetTripDetails: jest.Mock };
    let catalogClientMock: { getService: jest.Mock };
    let passengerCryptoMock: { decryptNationalId: jest.Mock };
    let sagaOrchestratorMock: {
        isNonRetriableError: jest.Mock;
        compensateAndCancel: jest.Mock;
        executeHoldSeatsStep: jest.Mock;
        executeInitiatePaymentStep: jest.Mock;
    };

    const buildBooking = (overrides: Partial<Booking> = {}): Booking =>
        ({
            id: 'booking-1',
            travellerId: 'traveller-1',
            status: BookingStatus.DRAFT_INITIATED,
            expiresAt: new Date(Date.now() + 10 * 60 * 1000),
            totalPiasters: 12840,
            ...overrides,
        }) as Booking;

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        jest.spyOn(FeeCalculatorUtil, 'calculate').mockReturnValue({
            currency: 'EGP',
            baseFarePiasters: 12000,
            bookingFeePiasters: 840,
            totalPiasters: 12840,
        } as any);

        selectQbMock = {
            setLock: jest.fn().mockReturnThis(),
            setOnLocked: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            limit: jest.fn().mockReturnThis(),
            getMany: jest.fn().mockResolvedValue([]),
        };

        txEntityManagerMock = {
            update: jest.fn().mockResolvedValue({ affected: 1 }),
        };

        bookingRepoMock = {
            findOne: jest.fn().mockResolvedValue(null),
            update: jest.fn().mockResolvedValue({ affected: 1 }),
        };

        passengerRepoMock = {
            find: jest.fn().mockResolvedValue([]),
        };

        sagaStepRepoMock = {
            findOne: jest.fn().mockResolvedValue(null),
            update: jest.fn().mockResolvedValue({ affected: 1 }),
        };

        dataSourceMock = {
            transaction: jest.fn().mockImplementation(async (arg1: any, arg2?: any) => {
                const cb = typeof arg1 === 'function' ? arg1 : arg2;
                return cb(txEntityManagerMock as unknown as EntityManager);
            }),
            getRepository: jest.fn((entity: any) => {
                if (entity === Booking) return bookingRepoMock;
                if (entity === BookingPassenger) return passengerRepoMock;
                if (entity === BookingSagaStep) return sagaStepRepoMock;
                return bookingRepoMock;
            }),
        };

        catalogServiceMock = {
            GetTripDetails: jest.fn().mockReturnValue(
                of({
                    coaches: [{ class_code: 'SECOND_AC', price_piasters: 12000 }],
                }),
            ),
        };

        catalogClientMock = {
            getService: jest.fn().mockReturnValue(catalogServiceMock),
        };

        passengerCryptoMock = {
            decryptNationalId: jest.fn((enc: string) => enc.replace(/^enc:/, '')),
        };

        sagaOrchestratorMock = {
            isNonRetriableError: jest.fn().mockReturnValue(false),
            compensateAndCancel: jest.fn().mockResolvedValue(undefined),
            executeHoldSeatsStep: jest.fn().mockResolvedValue({
                hold_id: 'hold-recovered-1',
                expires_at: '2026-12-02T17:00:00.000Z',
            }),
            executeInitiatePaymentStep: jest.fn().mockResolvedValue({
                payment_id: 'pay-recovered-1',
            }),
        };

        processor = new BookingRecoveryProcessor(
            dataSourceMock as unknown as DataSource,
            catalogClientMock as unknown as ClientGrpc,
            passengerCryptoMock as unknown as PassengerCryptoHelper,
            sagaOrchestratorMock as unknown as BookingSagaOrchestratorHelper,
        );

        processor.onModuleInit();
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('onModuleInit', () => {
        it('should resolve CatalogService from catalogClient', () => {
            expect(catalogClientMock.getService).toHaveBeenCalledWith('CatalogService');
        });
    });

    describe('recoverStuckBookings', () => {
        it('should filter out expired candidates and recover DRAFT_INITIATED booking through price lock and hold seats to DRAFT', async () => {
            const logSpy = jest.spyOn(Logger.prototype, 'log');
            const activeStuck = buildBooking({
                id: 'b-draft',
                status: BookingStatus.DRAFT_INITIATED,
                expiresAt: new Date(Date.now() + 10 * 60 * 1000),
            });
            const expiredCandidate = buildBooking({
                id: 'b-expired',
                status: BookingStatus.DRAFT_INITIATED,
                expiresAt: new Date(Date.now() - 10 * 1000),
            });

            selectQbMock.getMany.mockResolvedValueOnce([activeStuck, expiredCandidate]);
            bookingRepoMock.findOne.mockResolvedValueOnce(activeStuck);
            passengerRepoMock.find.mockResolvedValueOnce([
                {
                    id: 'pax-1',
                    passengerIndex: 0,
                    savedPassengerId: 'saved-pax-1',
                    nationalIdEncrypted: 'enc:30101011234567',
                },
            ]);
            sagaStepRepoMock.findOne.mockResolvedValueOnce({
                stepName: 'LOCK_PRICE',
                payload: {
                    language: 'ar',
                    legs: [
                        {
                            trip_id: 'trip-905',
                            origin_station_id: 'stn-cai',
                            destination_station_id: 'stn-sdg',
                            class_code: 'SECOND_AC',
                        },
                    ],
                },
            });

            await processor.recoverStuckBookings();

            expect(catalogServiceMock.GetTripDetails).toHaveBeenCalledWith({
                trip_id: 'trip-905',
                origin_station_id: 'stn-cai',
                destination_station_id: 'stn-sdg',
                language: 'ar',
                correlation_id: 'b-draft',
            });
            expect(FeeCalculatorUtil.calculate).toHaveBeenCalledWith([12000], 1);
            expect(bookingRepoMock.update).toHaveBeenCalledWith(
                { id: 'b-draft' },
                {
                    status: BookingStatus.PRICE_LOCKED,
                    currency: 'EGP',
                    baseFarePiasters: 12000,
                    bookingFeePiasters: 840,
                    totalPiasters: 12840,
                },
            );
            expect(passengerCryptoMock.decryptNationalId).toHaveBeenCalledWith('enc:30101011234567');
            expect(sagaOrchestratorMock.executeHoldSeatsStep).toHaveBeenCalledWith({
                bookingId: 'b-draft',
                travellerId: 'traveller-1',
                legs: [
                    {
                        trip_id: 'trip-905',
                        origin_station_id: 'stn-cai',
                        destination_station_id: 'stn-sdg',
                        class_code: 'SECOND_AC',
                    },
                ],
                passengers: [{ national_id: '30101011234567', passenger_id: 'saved-pax-1' }],
            });
            expect(txEntityManagerMock.update).toHaveBeenCalledWith(
                Booking,
                { id: 'b-draft' },
                {
                    holdId: 'hold-recovered-1',
                    expiresAt: new Date('2026-12-02T17:00:00.000Z'),
                    status: BookingStatus.DRAFT,
                },
            );
            expect(txEntityManagerMock.update).toHaveBeenCalledWith(
                BookingSagaStep,
                { bookingId: 'b-draft', stepName: 'HOLD_SEATS' },
                { status: SagaStepStatus.COMPLETED, lastError: null },
            );
            expect(logSpy).toHaveBeenCalledWith(
                '[Recovery] Recovered booking b-draft to DRAFT (hold=hold-recovered-1)',
            );
            // Expired candidate should not have been recovered
            expect(bookingRepoMock.findOne).toHaveBeenCalledTimes(1);
        });

        it('should skip GetTripDetails when booking is already PRICE_LOCKED and proceed directly to hold seats', async () => {
            const priceLockedBooking = buildBooking({
                id: 'b-locked',
                status: BookingStatus.PRICE_LOCKED,
            });
            selectQbMock.getMany.mockResolvedValueOnce([priceLockedBooking]);
            bookingRepoMock.findOne.mockResolvedValueOnce(priceLockedBooking);
            passengerRepoMock.find.mockResolvedValueOnce([
                {
                    id: 'pax-1',
                    passengerIndex: 0,
                    savedPassengerId: 'saved-pax-1',
                    nationalIdEncrypted: 'enc:30101011234567',
                },
            ]);
            sagaStepRepoMock.findOne.mockResolvedValueOnce({
                stepName: 'LOCK_PRICE',
                payload: {
                    legs: [
                        {
                            trip_id: 'trip-905',
                            origin_station_id: 'stn-cai',
                            destination_station_id: 'stn-sdg',
                            class_code: 'SECOND_AC',
                        },
                    ],
                },
            });

            await processor.recoverStuckBookings();

            expect(catalogServiceMock.GetTripDetails).not.toHaveBeenCalled();
            expect(sagaOrchestratorMock.executeHoldSeatsStep).toHaveBeenCalledTimes(1);
        });

        it('should initiate payment for TERMS_ACCEPTED bookings and recover to AWAITING_PAYMENT', async () => {
            const logSpy = jest.spyOn(Logger.prototype, 'log');
            const termsBooking = buildBooking({
                id: 'b-terms',
                status: BookingStatus.TERMS_ACCEPTED,
            });

            selectQbMock.getMany.mockResolvedValueOnce([termsBooking]);
            bookingRepoMock.findOne.mockResolvedValueOnce(termsBooking);
            passengerRepoMock.find.mockResolvedValueOnce([]);
            sagaStepRepoMock.findOne.mockResolvedValueOnce(null);

            await processor.recoverStuckBookings();

            expect(sagaOrchestratorMock.executeInitiatePaymentStep).toHaveBeenCalledWith(termsBooking);
            expect(logSpy).toHaveBeenCalledWith(
                '[Recovery] Recovered booking b-terms to AWAITING_PAYMENT (payment=pay-recovered-1)',
            );
        });

        it('should compensate and cancel booking when recovery fails with a non-retriable error', async () => {
            const warnSpy = jest.spyOn(Logger.prototype, 'warn');
            const failingBooking = buildBooking({
                id: 'b-fail',
                status: BookingStatus.TERMS_ACCEPTED,
            });
            const nonRetriableErr = new Error('TRIP_CANCELLED');

            selectQbMock.getMany.mockResolvedValueOnce([failingBooking]);
            bookingRepoMock.findOne
                .mockResolvedValueOnce(failingBooking)
                .mockResolvedValueOnce(failingBooking);
            passengerRepoMock.find.mockResolvedValueOnce([]);
            sagaStepRepoMock.findOne.mockResolvedValueOnce(null);
            sagaOrchestratorMock.executeInitiatePaymentStep.mockRejectedValueOnce(nonRetriableErr);
            sagaOrchestratorMock.isNonRetriableError.mockReturnValueOnce(true);

            await processor.recoverStuckBookings();

            expect(warnSpy).toHaveBeenCalledWith(
                '[Recovery] Failed recovering booking b-fail: TRIP_CANCELLED',
            );
            expect(sagaOrchestratorMock.isNonRetriableError).toHaveBeenCalledWith(nonRetriableErr);
            expect(sagaOrchestratorMock.compensateAndCancel).toHaveBeenCalledWith(
                failingBooking,
                'RECOVERY_NON_RETRIABLE_ERROR',
                BookingStatus.CANCELLED,
            );
        });

        it('should log warning without compensating when error is retriable', async () => {
            const warnSpy = jest.spyOn(Logger.prototype, 'warn');
            const failingBooking = buildBooking({
                id: 'b-retry',
                status: BookingStatus.TERMS_ACCEPTED,
            });

            selectQbMock.getMany.mockResolvedValueOnce([failingBooking]);
            bookingRepoMock.findOne.mockResolvedValueOnce(failingBooking);
            passengerRepoMock.find.mockResolvedValueOnce([]);
            sagaStepRepoMock.findOne.mockResolvedValueOnce(null);
            sagaOrchestratorMock.executeInitiatePaymentStep.mockRejectedValueOnce(
                new Error('Temporary timeout'),
            );
            sagaOrchestratorMock.isNonRetriableError.mockReturnValueOnce(false);

            await processor.recoverStuckBookings();

            expect(warnSpy).toHaveBeenCalledWith(
                '[Recovery] Failed recovering booking b-retry: Temporary timeout',
            );
            expect(sagaOrchestratorMock.compensateAndCancel).not.toHaveBeenCalled();
        });
    });
});