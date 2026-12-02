import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource, EntityManager } from 'typeorm';
import { ErrorCode } from '@app/common';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { BookingSagaStep, SagaStepStatus } from '../entities/booking-saga-step.entity';
import { BookingMapperHelper } from '../helpers/booking-mapper.helper';
import { BookingSagaOrchestratorHelper } from '../helpers/booking-saga-orchestrator.helper';
import { AcceptTermsUseCase } from './accept-terms.use-case';

describe('AcceptTermsUseCase', () => {
    let useCase: AcceptTermsUseCase;
    let bookingRepoMock: { findOne: jest.Mock };
    let txEntityManagerMock: {
        save: jest.Mock;
        findOne: jest.Mock;
        create: jest.Mock;
    };
    let dataSourceMock: {
        getRepository: jest.Mock;
        transaction: jest.Mock;
    };
    let mapperMock: { toResponse: jest.Mock };
    let sagaOrchestratorMock: {
        executeInitiatePaymentStep: jest.Mock;
        compensateAndCancel: jest.Mock;
        isNonRetriableError: jest.Mock;
    };

    const buildBooking = (overrides: Partial<Booking> = {}): Booking =>
        ({
            id: 'booking-1',
            travellerId: 'traveller-1',
            status: BookingStatus.DRAFT,
            expiresAt: new Date(Date.now() + 10 * 60 * 1000),
            termsAcceptedAt: null,
            termsVersion: null,
            termsIpAddress: null,
            termsUserAgent: null,
            passengers: [],
            legs: [],
            ...overrides,
        }) as unknown as Booking;

    beforeEach(() => {
        bookingRepoMock = {
            findOne: jest.fn().mockResolvedValue(null),
        };

        txEntityManagerMock = {
            save: jest.fn().mockImplementation(async (_entity, obj) => obj),
            findOne: jest.fn().mockResolvedValue(null),
            create: jest.fn().mockImplementation((_entity, data) => data),
        };

        dataSourceMock = {
            getRepository: jest.fn().mockReturnValue(bookingRepoMock),
            transaction: jest.fn().mockImplementation(async (arg1: any, arg2?: any) => {
                const cb = typeof arg1 === 'function' ? arg1 : arg2;
                return cb(txEntityManagerMock as unknown as EntityManager);
            }),
        };

        mapperMock = {
            toResponse: jest.fn().mockReturnValue({ booking_id: 'booking-1', status: 'AWAITING_PAYMENT' }),
        };

        sagaOrchestratorMock = {
            executeInitiatePaymentStep: jest.fn().mockResolvedValue({ payment_id: 'pay-1' }),
            compensateAndCancel: jest.fn().mockResolvedValue({
                seatsReleased: true,
                lateCaptureDetected: false,
            }),
            isNonRetriableError: jest.fn().mockReturnValue(false),
        };

        useCase = new AcceptTermsUseCase(
            dataSourceMock as unknown as DataSource,
            mapperMock as unknown as BookingMapperHelper,
            sagaOrchestratorMock as unknown as BookingSagaOrchestratorHelper,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('execute', () => {
        it('should throw NOT_FOUND when booking does not exist or belong to traveller', async () => {
            bookingRepoMock.findOne.mockResolvedValueOnce(null);

            let caught: unknown;
            try {
                await useCase.execute({
                    booking_id: 'missing-id',
                    traveller_id: 'traveller-1',
                });
            } catch (err) {
                caught = err;
            }

            expect(caught).toBeInstanceOf(RpcException);
            expect((caught as RpcException).getError()).toEqual({
                code: GrpcStatus.NOT_FOUND,
                message: JSON.stringify({
                    code: ErrorCode.BOOKING_NOT_FOUND,
                    message: 'Booking not found.',
                }),
            });
            expect(dataSourceMock.transaction).not.toHaveBeenCalled();
        });

        it('should throw BOOKING_HOLD_EXPIRED when booking expiresAt is in the past or status is EXPIRED', async () => {
            bookingRepoMock.findOne.mockResolvedValueOnce(
                buildBooking({ expiresAt: new Date(Date.now() - 5000) }),
            );

            let caught: unknown;
            try {
                await useCase.execute({
                    booking_id: 'booking-1',
                    traveller_id: 'traveller-1',
                });
            } catch (err) {
                caught = err;
            }

            expect(caught).toBeInstanceOf(RpcException);
            expect((caught as RpcException).getError()).toEqual({
                code: GrpcStatus.FAILED_PRECONDITION,
                message: JSON.stringify({
                    code: ErrorCode.BOOKING_HOLD_EXPIRED,
                    message: 'Booking hold has expired.',
                }),
            });
        });

        it('should throw VALIDATION_FAILED when booking is ABANDONED or CANCELLED', async () => {
            bookingRepoMock.findOne.mockResolvedValueOnce(
                buildBooking({ status: BookingStatus.CANCELLED }),
            );

            let caught: unknown;
            try {
                await useCase.execute({
                    booking_id: 'booking-1',
                    traveller_id: 'traveller-1',
                });
            } catch (err) {
                caught = err;
            }

            expect(caught).toBeInstanceOf(RpcException);
            expect((caught as RpcException).getError()).toEqual({
                code: GrpcStatus.FAILED_PRECONDITION,
                message: JSON.stringify({
                    code: ErrorCode.VALIDATION_FAILED,
                    message: 'Booking is no longer active.',
                }),
            });
        });

        it('should accept terms, transition DRAFT to TERMS_ACCEPTED, create INITIATE_PAYMENT step, execute payment step, and return mapped response', async () => {
            const initialBooking = buildBooking({ status: BookingStatus.DRAFT });
            const finalBooking = buildBooking({ status: BookingStatus.AWAITING_PAYMENT });

            bookingRepoMock.findOne
                .mockResolvedValueOnce(initialBooking)
                .mockResolvedValueOnce(finalBooking);

            const mappedResponse = { booking_id: 'booking-1', status: BookingStatus.AWAITING_PAYMENT };
            mapperMock.toResponse.mockReturnValueOnce(mappedResponse);

            const result = await useCase.execute({
                booking_id: 'booking-1',
                traveller_id: 'traveller-1',
                terms_version: 'v2.1',
                ip_address: '10.0.0.5',
                user_agent: 'Mozilla/5.0',
            });

            expect(initialBooking.termsAcceptedAt).toBeInstanceOf(Date);
            expect(initialBooking.termsVersion).toBe('v2.1');
            expect(initialBooking.termsIpAddress).toBe('10.0.0.5');
            expect(initialBooking.termsUserAgent).toBe('Mozilla/5.0');
            expect(initialBooking.status).toBe(BookingStatus.TERMS_ACCEPTED);

            expect(txEntityManagerMock.save).toHaveBeenCalledWith(Booking, initialBooking);
            expect(txEntityManagerMock.findOne).toHaveBeenCalledWith(BookingSagaStep, {
                where: { bookingId: 'booking-1', stepName: 'INITIATE_PAYMENT' },
            });
            expect(txEntityManagerMock.create).toHaveBeenCalledWith(
                BookingSagaStep,
                expect.objectContaining({
                    bookingId: 'booking-1',
                    stepName: 'INITIATE_PAYMENT',
                    idempotencyKey: 'pay:booking-1',
                    status: SagaStepStatus.PENDING,
                    attempts: 0,
                }),
            );
            expect(sagaOrchestratorMock.executeInitiatePaymentStep).toHaveBeenCalledWith(
                initialBooking,
            );
            expect(mapperMock.toResponse).toHaveBeenCalledWith(
                finalBooking,
                expect.any(Date),
            );
            expect(result).toBe(mappedResponse);
        });

        it('should not overwrite existing termsAcceptedAt or duplicate INITIATE_PAYMENT saga step', async () => {
            const existingAcceptedAt = new Date('2026-12-01T10:00:00.000Z');
            const booking = buildBooking({
                status: BookingStatus.AWAITING_PAYMENT,
                termsAcceptedAt: existingAcceptedAt,
                termsVersion: 'v1.0',
            });

            bookingRepoMock.findOne
                .mockResolvedValueOnce(booking)
                .mockResolvedValueOnce(booking);
            txEntityManagerMock.findOne.mockResolvedValueOnce({ id: 'existing-step-1' });

            await useCase.execute({
                booking_id: 'booking-1',
                traveller_id: 'traveller-1',
                terms_version: 'v9.9',
            });

            expect(booking.termsAcceptedAt).toBe(existingAcceptedAt);
            expect(booking.termsVersion).toBe('v1.0');
            expect(txEntityManagerMock.create).not.toHaveBeenCalled();
            expect(sagaOrchestratorMock.executeInitiatePaymentStep).not.toHaveBeenCalled();
        });

        it('should compensate with PASSENGER_ALREADY_BOOKED_ON_TRIP and rethrow ALREADY_EXISTS on duplicate passenger error', async () => {
            const booking = buildBooking({ status: BookingStatus.SEATS_HELD });
            bookingRepoMock.findOne.mockResolvedValueOnce(booking);
            sagaOrchestratorMock.executeInitiatePaymentStep.mockRejectedValueOnce({
                code: GrpcStatus.ALREADY_EXISTS,
                details: 'passenger_no_overlap violation',
            });

            let caught: unknown;
            try {
                await useCase.execute({
                    booking_id: 'booking-1',
                    traveller_id: 'traveller-1',
                });
            } catch (err) {
                caught = err;
            }

            expect(sagaOrchestratorMock.compensateAndCancel).toHaveBeenCalledWith(
                booking,
                'PASSENGER_ALREADY_BOOKED_ON_TRIP',
                BookingStatus.CANCELLED,
            );
            expect(caught).toBeInstanceOf(RpcException);
            expect((caught as RpcException).getError()).toEqual({
                code: GrpcStatus.ALREADY_EXISTS,
                message: JSON.stringify({
                    code: ErrorCode.PASSENGER_SEAT_OVERLAP,
                    message: 'Passenger already has an active booking on this trip.',
                }),
            });
        });

        it('should compensate with PAYMENT_INITIATION_FAILED and rethrow original error when non-retriable', async () => {
            const booking = buildBooking({ status: BookingStatus.PRICE_LOCKED });
            const paymentErr = new Error('Card issuer permanently declined');

            bookingRepoMock.findOne.mockResolvedValueOnce(booking);
            sagaOrchestratorMock.executeInitiatePaymentStep.mockRejectedValueOnce(paymentErr);
            sagaOrchestratorMock.isNonRetriableError.mockReturnValueOnce(true);

            await expect(
                useCase.execute({
                    booking_id: 'booking-1',
                    traveller_id: 'traveller-1',
                }),
            ).rejects.toBe(paymentErr);

            expect(sagaOrchestratorMock.compensateAndCancel).toHaveBeenCalledWith(
                booking,
                'PAYMENT_INITIATION_FAILED',
                BookingStatus.CANCELLED,
            );
        });

        it('should rethrow retriable error without compensating', async () => {
            const booking = buildBooking({ status: BookingStatus.DRAFT });
            const transientErr = new Error('Payment service timeout');

            bookingRepoMock.findOne.mockResolvedValueOnce(booking);
            sagaOrchestratorMock.executeInitiatePaymentStep.mockRejectedValueOnce(transientErr);
            sagaOrchestratorMock.isNonRetriableError.mockReturnValueOnce(false);

            await expect(
                useCase.execute({
                    booking_id: 'booking-1',
                    traveller_id: 'traveller-1',
                }),
            ).rejects.toBe(transientErr);

            expect(sagaOrchestratorMock.compensateAndCancel).not.toHaveBeenCalled();
        });
    });
});