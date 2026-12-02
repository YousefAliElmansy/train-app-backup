import { Logger } from '@nestjs/common';
import { ClientGrpc, RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource, EntityManager } from 'typeorm';
import { of, throwError } from 'rxjs';
import { ErrorCode } from '@app/common';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { BookingSagaStep, SagaStepStatus } from '../entities/booking-saga-step.entity';
import { BookingMapperHelper } from '../helpers/booking-mapper.helper';
import { BookingDraftPersistenceHelper } from '../helpers/booking-draft-persistence.helper';
import { BookingSagaStepHelper } from '../helpers/booking-saga-step.helper';
import { TripSnapshotHelper } from '../helpers/trip-snapshot.helper';
import { FeeCalculatorUtil } from '../../../common/utils/fee-calculator.util';
import { CreateDraftBookingUseCase } from './create-draft-booking.use-case';

describe('CreateDraftBookingUseCase', () => {
    let useCase: CreateDraftBookingUseCase;
    let bookingRepoMock: {
        findOne: jest.Mock;
        find: jest.Mock;
        update: jest.Mock;
    };
    let sagaStepRepoMock: { update: jest.Mock };
    let txEntityManagerMock: Record<string, jest.Mock>;
    let dataSourceMock: {
        getRepository: jest.Mock;
        transaction: jest.Mock;
    };
    let identityServiceMock: { ResolvePassengersForBooking: jest.Mock };
    let inventoryServiceMock: {
        CreateHold: jest.Mock;
        ReleaseHold: jest.Mock;
    };
    let identityClientMock: { getService: jest.Mock };
    let inventoryClientMock: { getService: jest.Mock };
    let draftPersistenceMock: {
        persistInitialDraft: jest.Mock;
        persistPriceLocked: jest.Mock;
        finalizeDraftWithHold: jest.Mock;
    };
    let sagaStepHelperMock: Record<string, jest.Mock>;
    let tripSnapshotHelperMock: { fetchSnapshots: jest.Mock };
    let mapperMock: { toResponse: jest.Mock };

    const validInput = {
        traveller_id: 'traveller-1',
        idempotency_key: 'idem-draft-1',
        saved_passenger_ids: ['pax-1'],
        legs: [
            {
                trip_id: 'trip-905',
                origin_station_id: 'CAI-RMS',
                destination_station_id: 'ALX-SDG',
                class_code: 'SECOND_AC',
            },
        ],
        language: 'ar',
        correlation_id: 'corr-1',
    };

    const resolvedPassengers = [
        {
            id: 'pax-1',
            firstName: 'Yousef',
            lastName: 'Elmansy',
            nationalId: '30101011234567',
            maskedNationalId: '301**********567',
            isSelf: true,
        },
    ];

    const tripSnapshots = [
        {
            tripId: 'trip-905',
            originStationId: 'CAI-RMS',
            destinationStationId: 'ALX-SDG',
            classCode: 'SECOND_AC',
            unitPricePiasters: 12000,
        },
    ];

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
        jest.spyOn(FeeCalculatorUtil, 'calculate').mockReturnValue({
            currency: 'EGP',
            baseFarePiasters: 12000,
            bookingFeePiasters: 840,
            totalPiasters: 12840,
        } as any);

        bookingRepoMock = {
            findOne: jest.fn().mockResolvedValue(null),
            find: jest.fn().mockResolvedValue([]),
            update: jest.fn().mockResolvedValue({ affected: 1 }),
        };

        sagaStepRepoMock = {
            update: jest.fn().mockResolvedValue({ affected: 1 }),
        };

        txEntityManagerMock = {};

        dataSourceMock = {
            getRepository: jest.fn((entity: any) => {
                if (entity === Booking) return bookingRepoMock;
                if (entity === BookingSagaStep) return sagaStepRepoMock;
                return bookingRepoMock;
            }),
            transaction: jest.fn().mockImplementation(async (arg1: any, arg2?: any) => {
                const cb = typeof arg1 === 'function' ? arg1 : arg2;
                return cb(txEntityManagerMock as unknown as EntityManager);
            }),
        };

        identityServiceMock = {
            ResolvePassengersForBooking: jest.fn().mockReturnValue(
                of({
                    passengers: [
                        {
                            id: 'pax-1',
                            firstName: 'Yousef',
                            lastName: 'Elmansy',
                            nationalId: '30101011234567',
                            maskedNationalId: '301**********567',
                            isSelf: true,
                        },
                    ],
                }),
            ),
        };

        inventoryServiceMock = {
            CreateHold: jest.fn().mockReturnValue(
                of({
                    hold_id: 'hold-1',
                    expires_at: '2026-12-02T17:00:00.000Z',
                }),
            ),
            ReleaseHold: jest.fn().mockReturnValue(of({ released: true })),
        };

        identityClientMock = {
            getService: jest.fn().mockReturnValue(identityServiceMock),
        };

        inventoryClientMock = {
            getService: jest.fn().mockReturnValue(inventoryServiceMock),
        };

        draftPersistenceMock = {
            persistInitialDraft: jest.fn().mockResolvedValue(undefined),
            persistPriceLocked: jest.fn().mockResolvedValue(undefined),
            finalizeDraftWithHold: jest.fn().mockResolvedValue({
                id: 'new-booking-id',
                bookingReference: 'ENR-12345678',
                status: BookingStatus.DRAFT,
            }),
        };

        sagaStepHelperMock = {};

        tripSnapshotHelperMock = {
            fetchSnapshots: jest.fn().mockResolvedValue(tripSnapshots),
        };

        mapperMock = {
            toResponse: jest.fn().mockReturnValue({
                booking_id: 'new-booking-id',
                status: BookingStatus.DRAFT,
            }),
        };

        useCase = new CreateDraftBookingUseCase(
            dataSourceMock as unknown as DataSource,
            identityClientMock as unknown as ClientGrpc,
            inventoryClientMock as unknown as ClientGrpc,
            draftPersistenceMock as unknown as BookingDraftPersistenceHelper,
            sagaStepHelperMock as unknown as BookingSagaStepHelper,
            tripSnapshotHelperMock as unknown as TripSnapshotHelper,
            mapperMock as unknown as BookingMapperHelper,
        );

        useCase.onModuleInit();
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    const expectRpcError = async (
        fn: () => Promise<unknown>,
        expectedGrpc: GrpcStatus,
        expectedCode?: ErrorCode,
    ) => {
        let caught: unknown;
        try {
            await fn();
        } catch (err) {
            caught = err;
        }
        expect(caught).toBeInstanceOf(RpcException);
        const errPayload = (caught as RpcException).getError() as {
            code: GrpcStatus;
            message: string;
        };
        expect(errPayload.code).toBe(expectedGrpc);
        if (expectedCode) {
            expect(JSON.parse(errPayload.message).code).toBe(expectedCode);
        }
    };

    describe('onModuleInit', () => {
        it('should resolve IdentityService and InventoryService from gRPC clients', () => {
            expect(identityClientMock.getService).toHaveBeenCalledWith('IdentityService');
            expect(inventoryClientMock.getService).toHaveBeenCalledWith('InventoryService');
        });
    });

    describe('execute', () => {
        it('should validate traveller, idempotency key, passenger count (1..4), and leg count (1..2)', async () => {
            await expectRpcError(
                () => useCase.execute({ ...validInput, traveller_id: '' }),
                GrpcStatus.INVALID_ARGUMENT,
                ErrorCode.VALIDATION_FAILED,
            );

            await expectRpcError(
                () => useCase.execute({ ...validInput, saved_passenger_ids: [] }),
                GrpcStatus.INVALID_ARGUMENT,
                ErrorCode.INVALID_PASSENGER_COUNT,
            );

            await expectRpcError(
                () =>
                    useCase.execute({
                        ...validInput,
                        saved_passenger_ids: ['p1', 'p2', 'p3', 'p4', 'p5'],
                    }),
                GrpcStatus.INVALID_ARGUMENT,
                ErrorCode.INVALID_PASSENGER_COUNT,
            );

            await expectRpcError(
                () => useCase.execute({ ...validInput, legs: [] }),
                GrpcStatus.INVALID_ARGUMENT,
                ErrorCode.VALIDATION_FAILED,
            );

            await expectRpcError(
                () =>
                    useCase.execute({
                        ...validInput,
                        legs: [validInput.legs[0], validInput.legs[0], validInput.legs[0]],
                    }),
                GrpcStatus.INVALID_ARGUMENT,
                ErrorCode.VALIDATION_FAILED,
            );
        });

        it('should return existing booking response for matching traveller or throw PERMISSION_DENIED on conflict', async () => {
            const existingBooking = {
                id: 'existing-1',
                travellerId: 'traveller-1',
                status: BookingStatus.DRAFT,
            } as Booking;
            bookingRepoMock.findOne.mockResolvedValueOnce(existingBooking);
            mapperMock.toResponse.mockReturnValueOnce({ booking_id: 'existing-1' });

            const res = await useCase.execute(validInput);
            expect(res).toEqual({ booking_id: 'existing-1' });
            expect(identityServiceMock.ResolvePassengersForBooking).not.toHaveBeenCalled();

            bookingRepoMock.findOne.mockResolvedValueOnce({
                id: 'existing-2',
                travellerId: 'other-traveller',
            } as Booking);

            await expectRpcError(
                () => useCase.execute(validInput),
                GrpcStatus.PERMISSION_DENIED,
                ErrorCode.VALIDATION_FAILED,
            );
        });

        it('should reject duplicate passenger on same trip in an active non-expired booking', async () => {
            bookingRepoMock.find.mockResolvedValueOnce([
                {
                    id: 'active-b-1',
                    status: BookingStatus.CONFIRMED,
                    expiresAt: null,
                    legs: [{ tripId: 'trip-905' }],
                    passengers: [{ savedPassengerId: 'pax-1' }],
                },
            ]);

            await expectRpcError(
                () => useCase.execute(validInput),
                GrpcStatus.ALREADY_EXISTS,
                ErrorCode.PASSENGER_SEAT_OVERLAP,
            );
        });

        it('should ignore expired non-confirmed bookings when checking duplicate passengers', async () => {
            bookingRepoMock.find.mockResolvedValueOnce([
                {
                    id: 'expired-b-1',
                    status: BookingStatus.DRAFT,
                    expiresAt: new Date(Date.now() - 60 * 1000),
                    legs: [{ tripId: 'trip-905' }],
                    passengers: [{ savedPassengerId: 'pax-1' }],
                },
            ]);

            const res = await useCase.execute(validInput);
            expect(res).toEqual({
                booking_id: 'new-booking-id',
                status: BookingStatus.DRAFT,
            });
        });

        it('should run full draft saga (persistInitialDraft -> fetchSnapshots -> persistPriceLocked -> CreateHold -> finalizeDraftWithHold)', async () => {
            const res = await useCase.execute(validInput);

            expect(identityServiceMock.ResolvePassengersForBooking).toHaveBeenCalledWith({
                userId: 'traveller-1',
                passengerIds: ['pax-1'],
            });
            expect(draftPersistenceMock.persistInitialDraft).toHaveBeenCalledWith(
                txEntityManagerMock,
                expect.objectContaining({
                    bookingId: expect.any(String),
                    bookingRef: expect.stringMatching(/^ENR-[0-9A-F]{8}$/),
                    travellerId: 'traveller-1',
                    idempotencyKey: 'idem-draft-1',
                    passengers: resolvedPassengers,
                    legsInput: validInput.legs,
                    language: 'ar',
                }),
            );
            expect(tripSnapshotHelperMock.fetchSnapshots).toHaveBeenCalledWith(
                validInput.legs,
                'ar',
                'corr-1',
            );
            expect(FeeCalculatorUtil.calculate).toHaveBeenCalledWith([12000], 1);
            expect(draftPersistenceMock.persistPriceLocked).toHaveBeenCalledWith(
                txEntityManagerMock,
                expect.objectContaining({
                    legsInput: validInput.legs,
                    pricing: expect.objectContaining({ totalPiasters: 12840 }),
                }),
            );
            expect(inventoryServiceMock.CreateHold).toHaveBeenCalledWith(
                expect.objectContaining({
                    traveller_id: 'traveller-1',
                    legs: validInput.legs,
                    passengers: [{ national_id: '30101011234567', passenger_id: 'pax-1' }],
                }),
            );
            expect(draftPersistenceMock.finalizeDraftWithHold).toHaveBeenCalledWith(
                txEntityManagerMock,
                expect.objectContaining({
                    travellerId: 'traveller-1',
                    totalPiasters: 12840,
                    holdOutcome: {
                        hold_id: 'hold-1',
                        expires_at: '2026-12-02T17:00:00.000Z',
                    },
                    tripSnapshots,
                    correlationId: 'corr-1',
                }),
            );
            expect(mapperMock.toResponse).toHaveBeenCalledTimes(1);
            expect(res).toEqual({
                booking_id: 'new-booking-id',
                status: BookingStatus.DRAFT,
            });
        });

        it('should mark LOCK_PRICE step FAILED and rethrow upstream gRPC error when snapshot fetch fails', async () => {
            tripSnapshotHelperMock.fetchSnapshots.mockRejectedValueOnce({
                code: GrpcStatus.UNAVAILABLE,
                details: 'Catalog down',
            });

            await expectRpcError(
                () => useCase.execute(validInput),
                GrpcStatus.UNAVAILABLE,
            );

            expect(sagaStepRepoMock.update).toHaveBeenCalledWith(
                { bookingId: expect.any(String), stepName: 'LOCK_PRICE' },
                expect.objectContaining({
                    status: SagaStepStatus.FAILED,
                    attempts: expect.any(Function),
                    lastError: 'Catalog down',
                }),
            );
        });

        it('should mark HOLD_SEATS step FAILED, cancel booking on duplicate passenger error, and throw ALREADY_EXISTS', async () => {
            inventoryServiceMock.CreateHold.mockReturnValueOnce(
                throwError(() => ({
                    code: GrpcStatus.ALREADY_EXISTS,
                    details: 'passenger_no_overlap',
                })),
            );

            await expectRpcError(
                () => useCase.execute(validInput),
                GrpcStatus.ALREADY_EXISTS,
                ErrorCode.PASSENGER_SEAT_OVERLAP,
            );

            expect(sagaStepRepoMock.update).toHaveBeenCalledWith(
                { bookingId: expect.any(String), stepName: 'HOLD_SEATS' },
                expect.objectContaining({ status: SagaStepStatus.FAILED }),
            );
            expect(bookingRepoMock.update).toHaveBeenCalledWith(
                { id: expect.any(String) },
                { status: BookingStatus.CANCELLED },
            );
        });

        it('should compensate hold via ReleaseHold and rethrow error when finalizeDraftWithHold fails', async () => {
            const dbErr = new Error('Deadlock on finalize');
            draftPersistenceMock.finalizeDraftWithHold.mockRejectedValueOnce(dbErr);

            await expect(useCase.execute(validInput)).rejects.toBe(dbErr);

            expect(inventoryServiceMock.ReleaseHold).toHaveBeenCalledWith({
                hold_id: 'hold-1',
                traveller_id: 'traveller-1',
                reason: 'BOOKING_DRAFT_PERSIST_FAILED',
            });
        });
    });
});