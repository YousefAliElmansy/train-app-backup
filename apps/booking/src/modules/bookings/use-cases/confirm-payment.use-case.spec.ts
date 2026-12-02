import { Logger } from '@nestjs/common';
import { ClientGrpc, RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { Repository } from 'typeorm';
import { of, throwError } from 'rxjs';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { ConfirmPaymentUseCase } from './confirm-payment.use-case';

describe('ConfirmPaymentUseCase', () => {
    let useCase: ConfirmPaymentUseCase;
    let bookingRepoMock: {
        findOne: jest.Mock;
        save: jest.Mock;
    };
    let inventoryServiceMock: { ExtendHold: jest.Mock };
    let paymentServiceMock: { InitiatePayment: jest.Mock };
    let inventoryClientMock: { getService: jest.Mock };
    let paymentClientMock: { getService: jest.Mock };

    const buildBooking = (overrides: Partial<Booking> = {}): Booking =>
        ({
            id: 'booking-1',
            bookingReference: 'ENR-905-001',
            travellerId: 'traveller-1',
            status: BookingStatus.TERMS_ACCEPTED,
            totalPiasters: 12840,
            currency: 'EGP',
            holdId: 'hold-1',
            paymentId: null,
            providerIntentId: null,
            checkoutUrl: null,
            expiresAt: new Date(Date.now() + 5 * 60 * 1000),
            ...overrides,
        }) as unknown as Booking;

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

        bookingRepoMock = {
            findOne: jest.fn().mockResolvedValue(null),
            save: jest.fn().mockImplementation(async (b: Booking) => b),
        };

        inventoryServiceMock = {
            ExtendHold: jest.fn().mockReturnValue(
                of({
                    extended: true,
                    expires_at: '2026-12-02T17:10:00.000Z',
                }),
            ),
        };

        paymentServiceMock = {
            InitiatePayment: jest.fn().mockReturnValue(
                of({
                    payment_id: 'pay-1',
                    provider_intent_id: 'pi_test_123',
                    status: 'PENDING',
                    requires_action: false,
                    client_secret: 'pi_test_123_secret',
                    checkout_url: 'https://checkout.stripe.com/c/pay_1',
                }),
            ),
        };

        inventoryClientMock = {
            getService: jest.fn().mockReturnValue(inventoryServiceMock),
        };

        paymentClientMock = {
            getService: jest.fn().mockReturnValue(paymentServiceMock),
        };

        useCase = new ConfirmPaymentUseCase(
            bookingRepoMock as unknown as Repository<Booking>,
            inventoryClientMock as unknown as ClientGrpc,
            paymentClientMock as unknown as ClientGrpc,
        );

        useCase.onModuleInit();
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('onModuleInit', () => {
        it('should resolve InventoryService and PaymentService from gRPC clients', () => {
            expect(inventoryClientMock.getService).toHaveBeenCalledWith('InventoryService');
            expect(paymentClientMock.getService).toHaveBeenCalledWith('PaymentService');
        });
    });

    describe('execute', () => {
        it('should throw NOT_FOUND when booking is missing or travellerId does not match', async () => {
            bookingRepoMock.findOne.mockResolvedValueOnce(buildBooking({ travellerId: 'other-user' }));

            let caught: unknown;
            try {
                await useCase.execute({
                    bookingId: 'booking-1',
                    travellerId: 'traveller-1',
                    savedCardId: 'card-1',
                });
            } catch (err) {
                caught = err;
            }

            expect(caught).toBeInstanceOf(RpcException);
            expect((caught as RpcException).getError()).toEqual({
                code: GrpcStatus.NOT_FOUND,
                message: 'BOOKING_NOT_FOUND',
            });
            expect(paymentServiceMock.InitiatePayment).not.toHaveBeenCalled();
        });

        it('should throw FAILED_PRECONDITION when booking is expired or in terminal status', async () => {
            bookingRepoMock.findOne.mockResolvedValueOnce(
                buildBooking({ expiresAt: new Date(Date.now() - 1000) }),
            );

            let caught: unknown;
            try {
                await useCase.execute({
                    bookingId: 'booking-1',
                    travellerId: 'traveller-1',
                    savedCardId: 'card-1',
                });
            } catch (err) {
                caught = err;
            }

            expect(caught).toBeInstanceOf(RpcException);
            expect((caught as RpcException).getError()).toEqual({
                code: GrpcStatus.FAILED_PRECONDITION,
                message: 'BOOKING_HOLD_EXPIRED',
            });
            expect(paymentServiceMock.InitiatePayment).not.toHaveBeenCalled();
        });

        it('should initiate payment with default idempotency key and save booking as AWAITING_PAYMENT', async () => {
            const expiresAt = new Date('2026-12-02T17:00:00.000Z');
            const booking = buildBooking({ expiresAt, totalPiasters: 15000 });
            bookingRepoMock.findOne.mockResolvedValueOnce(booking);

            const result = await useCase.execute({
                bookingId: 'booking-1',
                travellerId: 'traveller-1',
                savedCardId: 'card-99',
            });

            expect(paymentServiceMock.InitiatePayment).toHaveBeenCalledWith({
                booking_id: 'booking-1',
                booking_reference: 'ENR-905-001',
                traveller_id: 'traveller-1',
                idempotency_key: 'pay:booking-1',
                amount_piasters: 15000,
                currency: 'EGP',
                expires_at: expiresAt.toISOString(),
                correlation_id: 'booking-1',
                saved_card_id: 'card-99',
            });

            expect(booking.status).toBe(BookingStatus.AWAITING_PAYMENT);
            expect(booking.paymentId).toBe('pay-1');
            expect(booking.providerIntentId).toBe('pi_test_123');
            expect(booking.checkoutUrl).toBe('https://checkout.stripe.com/c/pay_1');
            expect(bookingRepoMock.save).toHaveBeenCalledWith(booking);

            expect(result).toEqual({
                booking_id: 'booking-1',
                booking_reference: 'ENR-905-001',
                booking_status: BookingStatus.AWAITING_PAYMENT,
                payment_id: 'pay-1',
                provider_intent_id: 'pi_test_123',
                payment_status: 'PENDING',
                client_secret: 'pi_test_123_secret',
                requires_action: false,
                hold_extended: false,
                expires_at: expiresAt.toISOString(),
            });
            expect(inventoryServiceMock.ExtendHold).not.toHaveBeenCalled();
        });

        it('should return CONFIRMED as response booking_status when payment is already CAPTURED', async () => {
            const booking = buildBooking();
            bookingRepoMock.findOne.mockResolvedValueOnce(booking);
            paymentServiceMock.InitiatePayment.mockReturnValueOnce(
                of({
                    payment_id: 'pay-instant',
                    provider_intent_id: 'pi_instant',
                    status: 'CAPTURED',
                    requires_action: false,
                }),
            );

            const result = await useCase.execute({
                bookingId: 'booking-1',
                travellerId: 'traveller-1',
                savedCardId: 'card-1',
                idempotencyKey: '  custom-idem-key  ',
                correlationId: 'corr-77',
            });

            expect(paymentServiceMock.InitiatePayment).toHaveBeenCalledWith(
                expect.objectContaining({
                    idempotency_key: 'custom-idem-key',
                    correlation_id: 'corr-77',
                }),
            );
            expect(result.booking_status).toBe(BookingStatus.CONFIRMED);
            expect(result.payment_status).toBe('CAPTURED');
        });

        it('should extend hold during 3DS when requires_action is true and ExtendHold succeeds', async () => {
            const booking = buildBooking({ holdId: 'hold-3ds' });
            bookingRepoMock.findOne.mockResolvedValueOnce(booking);
            paymentServiceMock.InitiatePayment.mockReturnValueOnce(
                of({
                    payment_id: 'pay-3ds',
                    provider_intent_id: 'pi_3ds',
                    status: 'REQUIRES_ACTION',
                    requires_action: true,
                    client_secret: 'secret_3ds',
                }),
            );
            inventoryServiceMock.ExtendHold.mockReturnValueOnce(
                of({
                    extended: true,
                    expires_at: '2026-12-02T17:15:00.000Z',
                }),
            );

            const result = await useCase.execute({
                bookingId: 'booking-1',
                travellerId: 'traveller-1',
                savedCardId: 'card-1',
            });

            expect(inventoryServiceMock.ExtendHold).toHaveBeenCalledWith({
                hold_id: 'hold-3ds',
                traveller_id: 'traveller-1',
                booking_id: 'booking-1',
                extra_seconds: 300,
                reason: '3DS_AUTHENTICATION',
            });
            expect(result.hold_extended).toBe(true);
            expect(result.requires_action).toBe(true);
            expect(result.expires_at).toBe('2026-12-02T17:15:00.000Z');
        });

        it('should warn and keep hold_extended=false when 3DS ExtendHold fails', async () => {
            const warnSpy = jest.spyOn(Logger.prototype, 'warn');
            const initialExpiresAt = new Date('2026-12-02T17:00:00.000Z');
            const booking = buildBooking({ holdId: 'hold-3ds', expiresAt: initialExpiresAt });

            bookingRepoMock.findOne.mockResolvedValueOnce(booking);
            paymentServiceMock.InitiatePayment.mockReturnValueOnce(
                of({
                    payment_id: 'pay-3ds',
                    provider_intent_id: 'pi_3ds',
                    status: 'REQUIRES_ACTION',
                    requires_action: true,
                }),
            );
            inventoryServiceMock.ExtendHold.mockReturnValueOnce(
                throwError(() => new Error('Inventory unavailable')),
            );

            const result = await useCase.execute({
                bookingId: 'booking-1',
                travellerId: 'traveller-1',
                savedCardId: 'card-1',
            });

            expect(warnSpy).toHaveBeenCalledWith(
                'Failed extending hold [hold-3ds] during 3DS for booking [booking-1]: Inventory unavailable',
            );
            expect(result.hold_extended).toBe(false);
            expect(result.expires_at).toBe(initialExpiresAt.toISOString());
        });
    });
});