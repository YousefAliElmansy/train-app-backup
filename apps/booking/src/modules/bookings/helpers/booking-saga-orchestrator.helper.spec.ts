import { ClientGrpc } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource, EntityManager } from 'typeorm';
import { of, throwError } from 'rxjs';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { BookingSagaStep, SagaStepStatus } from '../entities/booking-saga-step.entity';
import { BookingCompensationHelper } from './booking-compensation.helper';
import { LatePaymentCaptureHelper } from './late-payment-capture.helper';
import { BookingSagaOrchestratorHelper } from './booking-saga-orchestrator.helper';

describe('BookingSagaOrchestratorHelper', () => {
    let helper: BookingSagaOrchestratorHelper;
    let dataSourceMock: {
        getRepository: jest.Mock;
        transaction: jest.Mock;
    };
    let sagaStepRepoMock: { update: jest.Mock };
    let entityManagerMock: { update: jest.Mock };
    let inventoryServiceMock: {
        CreateHold: jest.Mock;
        ConfirmHold: jest.Mock;
    };
    let paymentServiceMock: { InitiatePayment: jest.Mock };
    let inventoryClientMock: { getService: jest.Mock };
    let paymentClientMock: { getService: jest.Mock };
    let compensationHelperMock: { compensateAndCancel: jest.Mock };
    let latePaymentCaptureHelperMock: { handleLatePaymentCapture: jest.Mock };

    const buildBooking = (overrides: Partial<Booking> = {}): Booking =>
        ({
            id: 'booking-1',
            bookingReference: 'ENR-12345678',
            travellerId: 'traveller-1',
            holdId: 'hold-1',
            totalPiasters: 12840,
            currency: 'EGP',
            expiresAt: new Date('2026-12-02T15:00:00.000Z'),
            status: BookingStatus.DRAFT,
            ...overrides,
        }) as Booking;

    beforeEach(() => {
        sagaStepRepoMock = {
            update: jest.fn().mockResolvedValue({ affected: 1 }),
        };

        entityManagerMock = {
            update: jest.fn().mockResolvedValue({ affected: 1 }),
        };

        dataSourceMock = {
            getRepository: jest.fn().mockReturnValue(sagaStepRepoMock),
            transaction: jest.fn().mockImplementation(async (arg1: any, arg2?: any) => {
                const cb = typeof arg1 === 'function' ? arg1 : arg2;
                return cb(entityManagerMock as unknown as EntityManager);
            }),
        };

        inventoryServiceMock = {
            CreateHold: jest.fn().mockReturnValue(of({ hold_id: 'hold-1' })),
            ConfirmHold: jest.fn().mockReturnValue(of({ confirmed: true, status: 'CONFIRMED' })),
        };

        paymentServiceMock = {
            InitiatePayment: jest.fn().mockReturnValue(
                of({
                    payment_id: 'pay-1',
                    provider_intent_id: 'pi_123',
                    checkout_url: 'https://checkout.stripe.com/pay/cs_test_123',
                }),
            ),
        };

        inventoryClientMock = {
            getService: jest.fn().mockReturnValue(inventoryServiceMock),
        };

        paymentClientMock = {
            getService: jest.fn().mockReturnValue(paymentServiceMock),
        };

        compensationHelperMock = {
            compensateAndCancel: jest.fn().mockResolvedValue({
                seatsReleased: true,
                lateCaptureDetected: false,
            }),
        };

        latePaymentCaptureHelperMock = {
            handleLatePaymentCapture: jest.fn().mockResolvedValue(undefined),
        };

        helper = new BookingSagaOrchestratorHelper(
            dataSourceMock as unknown as DataSource,
            inventoryClientMock as unknown as ClientGrpc,
            paymentClientMock as unknown as ClientGrpc,
            compensationHelperMock as unknown as BookingCompensationHelper,
            latePaymentCaptureHelperMock as unknown as LatePaymentCaptureHelper,
        );

        helper.onModuleInit();
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('onModuleInit', () => {
        it('should resolve InventoryService and PaymentService gRPC services', () => {
            expect(inventoryClientMock.getService).toHaveBeenCalledWith('InventoryService');
            expect(paymentClientMock.getService).toHaveBeenCalledWith('PaymentService');
        });
    });

    describe('isNonRetriableError', () => {
        it('should return true for non-retriable gRPC status codes', () => {
            const codes = [
                GrpcStatus.FAILED_PRECONDITION,
                GrpcStatus.INVALID_ARGUMENT,
                GrpcStatus.NOT_FOUND,
                GrpcStatus.PERMISSION_DENIED,
            ];

            for (const code of codes) {
                expect(helper.isNonRetriableError({ code })).toBe(true);
            }
        });

        it('should return true when error details or message includes non-retriable keywords', () => {
            expect(helper.isNonRetriableError({ details: 'SALES_CLOSED on trip' })).toBe(true);
            expect(helper.isNonRetriableError({ message: 'TRIP_CANCELLED' })).toBe(true);
            expect(helper.isNonRetriableError({ message: 'INVALID_ARGUMENT payload' })).toBe(true);
        });

        it('should return false for retriable errors', () => {
            expect(
                helper.isNonRetriableError({
                    code: GrpcStatus.UNAVAILABLE,
                    message: 'Connection dropped',
                }),
            ).toBe(false);
        });
    });

    describe('executeHoldSeatsStep', () => {
        it('should call CreateHold with expected payload and return hold response', async () => {
            const holdResponse = { hold_id: 'hold-77', expires_at: '2026-12-02T15:00:00.000Z' };
            inventoryServiceMock.CreateHold.mockReturnValueOnce(of(holdResponse));

            const result = await helper.executeHoldSeatsStep({
                bookingId: 'booking-1',
                travellerId: 'traveller-1',
                legs: [
                    {
                        trip_id: 'trip-905',
                        origin_station_id: 'stn-cai',
                        destination_station_id: 'stn-sdg',
                        class_code: 'SECOND_AC',
                    },
                ],
                passengers: [{ national_id: '30101011234567', passenger_id: 'pax-1' }],
            });

            expect(result).toEqual(holdResponse);
            expect(inventoryServiceMock.CreateHold).toHaveBeenCalledWith({
                traveller_id: 'traveller-1',
                idempotency_key: 'hold:booking-1',
                legs: [
                    {
                        trip_id: 'trip-905',
                        origin_station_id: 'stn-cai',
                        destination_station_id: 'stn-sdg',
                        class_code: 'SECOND_AC',
                    },
                ],
                passengers: [{ national_id: '30101011234567', passenger_id: 'pax-1' }],
            });
            expect(sagaStepRepoMock.update).not.toHaveBeenCalled();
        });

        it('should mark HOLD_SEATS step as FAILED and rethrow error when CreateHold fails', async () => {
            const boom = new Error('Seat hold unavailable');
            inventoryServiceMock.CreateHold.mockReturnValueOnce(throwError(() => boom));

            await expect(
                helper.executeHoldSeatsStep({
                    bookingId: 'booking-1',
                    travellerId: 'traveller-1',
                    legs: [],
                    passengers: [],
                }),
            ).rejects.toThrow('Seat hold unavailable');

            expect(dataSourceMock.getRepository).toHaveBeenCalledWith(BookingSagaStep);
            expect(sagaStepRepoMock.update).toHaveBeenCalledWith(
                { bookingId: 'booking-1', stepName: 'HOLD_SEATS' },
                expect.objectContaining({
                    status: SagaStepStatus.FAILED,
                    lastError: 'Seat hold unavailable',
                    attempts: expect.any(Function),
                }),
            );
        });
    });

    describe('confirmHold', () => {
        it('should return confirmed: true immediately when booking has no holdId', async () => {
            const booking = buildBooking({ holdId: undefined });

            const result = await helper.confirmHold(booking);

            expect(result).toEqual({ confirmed: true, status: 'confirmed' });
            expect(inventoryServiceMock.ConfirmHold).not.toHaveBeenCalled();
        });

        it('should call ConfirmHold and map response fields', async () => {
            inventoryServiceMock.ConfirmHold.mockReturnValueOnce(
                of({ confirmed: false, status: 'EXPIRED' }),
            );

            const booking = buildBooking({ id: 'booking-5', travellerId: 'trav-5', holdId: 'hold-5' });
            const result = await helper.confirmHold(booking);

            expect(inventoryServiceMock.ConfirmHold).toHaveBeenCalledWith({
                hold_id: 'hold-5',
                traveller_id: 'trav-5',
                booking_id: 'booking-5',
            });
            expect(result).toEqual({ confirmed: false, status: 'EXPIRED' });
        });
    });

    describe('executeInitiatePaymentStep', () => {
        it('should initiate payment, update booking to AWAITING_PAYMENT, complete INITIATE_PAYMENT step, and return response', async () => {
            const payRes = {
                payment_id: 'pay-99',
                provider_intent_id: 'pi_99',
                checkout_url: 'stripe://pi_99',
            };
            paymentServiceMock.InitiatePayment.mockReturnValueOnce(of(payRes));

            const booking = buildBooking();
            const result = await helper.executeInitiatePaymentStep(booking);

            expect(result).toEqual(payRes);
            expect(paymentServiceMock.InitiatePayment).toHaveBeenCalledWith({
                booking_id: 'booking-1',
                booking_reference: 'ENR-12345678',
                traveller_id: 'traveller-1',
                idempotency_key: 'pay:booking-1',
                amount_piasters: 12840,
                currency: 'EGP',
                expires_at: '2026-12-02T15:00:00.000Z',
                correlation_id: 'booking-1',
            });

            expect(entityManagerMock.update).toHaveBeenCalledWith(
                Booking,
                { id: 'booking-1' },
                {
                    status: BookingStatus.AWAITING_PAYMENT,
                    paymentId: 'pay-99',
                    providerIntentId: 'pi_99',
                    checkoutUrl: 'stripe://pi_99',
                },
            );

            expect(entityManagerMock.update).toHaveBeenCalledWith(
                BookingSagaStep,
                { bookingId: 'booking-1', stepName: 'INITIATE_PAYMENT' },
                expect.objectContaining({
                    status: SagaStepStatus.COMPLETED,
                    lastError: null,
                    attempts: expect.any(Function),
                }),
            );
        });

        it('should mark INITIATE_PAYMENT step as FAILED and rethrow when InitiatePayment throws', async () => {
            paymentServiceMock.InitiatePayment.mockReturnValueOnce(
                throwError(() => new Error('Payment gateway error')),
            );

            const booking = buildBooking({
                totalPiasters: undefined,
                currency: '',
                expiresAt: undefined,
            });

            await expect(helper.executeInitiatePaymentStep(booking)).rejects.toThrow(
                'Payment gateway error',
            );

            expect(paymentServiceMock.InitiatePayment).toHaveBeenCalledWith(
                expect.objectContaining({
                    amount_piasters: 0,
                    currency: 'EGP',
                    expires_at: '',
                }),
            );
            expect(sagaStepRepoMock.update).toHaveBeenCalledWith(
                { bookingId: 'booking-1', stepName: 'INITIATE_PAYMENT' },
                expect.objectContaining({
                    status: SagaStepStatus.FAILED,
                    lastError: 'Payment gateway error',
                }),
            );
        });
    });

    describe('delegated helpers', () => {
        it('should delegate handleLatePaymentCapture to LatePaymentCaptureHelper', async () => {
            const booking = buildBooking();
            await helper.handleLatePaymentCapture(booking);

            expect(latePaymentCaptureHelperMock.handleLatePaymentCapture).toHaveBeenCalledWith(
                booking,
            );
        });

        it('should delegate compensateAndCancel to BookingCompensationHelper', async () => {
            const booking = buildBooking();
            const res = await helper.compensateAndCancel(
                booking,
                'EXPIRED',
                BookingStatus.EXPIRED,
            );

            expect(compensationHelperMock.compensateAndCancel).toHaveBeenCalledWith(
                booking,
                'EXPIRED',
                BookingStatus.EXPIRED,
            );
            expect(res).toEqual({ seatsReleased: true, lateCaptureDetected: false });
        });
    });
});