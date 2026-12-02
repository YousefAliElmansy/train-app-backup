import { ConfigService } from '@nestjs/config';
import { RpcException } from '@nestjs/microservices';
import Stripe from 'stripe';
import { ErrorCode } from '@app/common';
import {
    CancelPaymentIntentInput,
    CreatePaymentIntentInput,
    CreateRefundInput,
} from './payment-provider.interface';
import { StripePaymentProvider } from './stripe-payment.provider';

describe('StripePaymentProvider', () => {
    let provider: StripePaymentProvider;
    let stripeMock: {
        paymentIntents: {
            create: jest.Mock;
            update: jest.Mock;
            confirm: jest.Mock;
            retrieve: jest.Mock;
            cancel: jest.Mock;
        };
        refunds: {
            create: jest.Mock;
        };
    };
    let configServiceMock: { get: jest.Mock };

    const createBaseIntentInput = (
        overrides: Partial<CreatePaymentIntentInput> = {},
    ): CreatePaymentIntentInput => ({
        paymentId: 'pay-1',
        bookingId: 'bkg-1',
        bookingReference: 'TRN-100',
        travellerId: 'trv-1',
        amountPiasters: 5000,
        currency: 'egp',
        expiresAt: '2026-12-03T00:00:00.000Z',
        idempotencyKey: 'idem-pi-1',
        correlationId: 'corr-1',
        ...overrides,
    });

    const createCardError = (params: {
        declineCode?: string;
        code?: string;
        intentId?: string;
        clientSecret?: string | null;
    }) => {
        const err = Object.create(Stripe.errors.StripeCardError.prototype);
        err.message = 'Card error';
        err.decline_code = params.declineCode;
        err.code = params.code;
        err.payment_intent = params.intentId
            ? { id: params.intentId, client_secret: params.clientSecret ?? null }
            : undefined;
        return err;
    };

    beforeEach(() => {
        stripeMock = {
            paymentIntents: {
                create: jest.fn(),
                update: jest.fn(),
                confirm: jest.fn(),
                retrieve: jest.fn(),
                cancel: jest.fn(),
            },
            refunds: {
                create: jest.fn(),
            },
        };

        configServiceMock = {
            get: jest.fn((key: string, defaultValue?: unknown) => {
                if (key === 'payment.stripe.minChargePiasters') return 2000;
                if (key === 'payment.stripe.currency') return 'EGP';
                return defaultValue;
            }),
        };

        provider = new StripePaymentProvider(
            stripeMock as unknown as Stripe,
            configServiceMock as unknown as ConfigService,
        );
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    describe('createPaymentIntent', () => {
        it('should throw RpcException PAYMENT_PROVIDER_UNAVAILABLE when stripe client is null', async () => {
            const nullProvider = new StripePaymentProvider(
                null,
                configServiceMock as unknown as ConfigService,
            );

            await expect(nullProvider.createPaymentIntent(createBaseIntentInput())).rejects.toThrow(
                RpcException,
            );

            try {
                await nullProvider.createPaymentIntent(createBaseIntentInput());
            } catch (err) {
                expect((err as RpcException).getError()).toEqual({
                    code: ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE,
                    message: 'Payment temporarily unavailable',
                });
            }
        });

        it('should throw VALIDATION_FAILED when amountPiasters is below minimum or not an integer', async () => {
            await expect(
                provider.createPaymentIntent(createBaseIntentInput({ amountPiasters: 1999 })),
            ).rejects.toThrow(RpcException);

            try {
                await provider.createPaymentIntent(createBaseIntentInput({ amountPiasters: 50.5 }));
            } catch (err) {
                expect((err as RpcException).getError()).toEqual({
                    code: ErrorCode.VALIDATION_FAILED,
                    message: 'AMOUNT_BELOW_MINIMUM_CHARGE',
                });
            }
        });

        it('should create a new PaymentIntent with automatic_payment_methods and idempotencyKey', async () => {
            stripeMock.paymentIntents.create.mockResolvedValueOnce({
                id: 'pi_new_1',
                client_secret: 'pi_new_1_secret',
                status: 'requires_payment_method',
            });

            const res = await provider.createPaymentIntent(createBaseIntentInput());

            expect(stripeMock.paymentIntents.create).toHaveBeenCalledWith(
                {
                    amount: 5000,
                    currency: 'egp',
                    automatic_payment_methods: { enabled: true },
                    metadata: {
                        paymentId: 'pay-1',
                        bookingId: 'bkg-1',
                        bookingReference: 'TRN-100',
                        travellerId: 'trv-1',
                        savedCardId: '',
                        correlationId: 'corr-1',
                    },
                },
                { idempotencyKey: 'idem-pi-1' },
            );
            expect(res).toEqual({
                provider: 'stripe',
                providerIntentId: 'pi_new_1',
                clientSecret: 'pi_new_1_secret',
                checkoutUrl: 'stripe://payment-intent/pi_new_1?client_secret=pi_new_1_secret',
                status: 'PENDING',
                requiresAction: false,
                declineCode: null,
            });
        });

        it('should create and confirm off_session saved card PaymentIntent and map REQUIRES_ACTION', async () => {
            stripeMock.paymentIntents.create.mockResolvedValueOnce({
                id: 'pi_saved_1',
                client_secret: null,
                status: 'requires_action',
            });

            const res = await provider.createPaymentIntent(
                createBaseIntentInput({
                    stripeCustomerId: 'cus_1',
                    stripePaymentMethodId: 'pm_1',
                    savedCardId: 'card_1',
                    currency: undefined,
                }),
            );

            expect(stripeMock.paymentIntents.create).toHaveBeenCalledWith(
                {
                    amount: 5000,
                    currency: 'egp',
                    customer: 'cus_1',
                    payment_method: 'pm_1',
                    payment_method_types: ['card'],
                    confirm: true,
                    off_session: true,
                    metadata: {
                        paymentId: 'pay-1',
                        bookingId: 'bkg-1',
                        bookingReference: 'TRN-100',
                        travellerId: 'trv-1',
                        savedCardId: 'card_1',
                        correlationId: 'corr-1',
                    },
                },
                { idempotencyKey: 'idem-pi-1' },
            );
            expect(res).toEqual({
                provider: 'stripe',
                providerIntentId: 'pi_saved_1',
                clientSecret: null,
                checkoutUrl: 'stripe://payment-intent/pi_saved_1',
                status: 'REQUIRES_ACTION',
                requiresAction: true,
                declineCode: null,
            });
        });

        it('should update existingPaymentIntentId and confirm when paymentMethodId is provided and status is active', async () => {
            stripeMock.paymentIntents.update.mockResolvedValueOnce({
                id: 'pi_existing_1',
                client_secret: 'sec_existing',
                status: 'requires_payment_method',
            });
            stripeMock.paymentIntents.confirm.mockResolvedValueOnce({
                id: 'pi_existing_1',
                client_secret: 'sec_existing',
                status: 'succeeded',
            });

            const res = await provider.createPaymentIntent(
                createBaseIntentInput({
                    existingPaymentIntentId: 'pi_existing_1',
                    stripeCustomerId: 'cus_1',
                    stripePaymentMethodId: 'pm_1',
                }),
            );

            expect(stripeMock.paymentIntents.update).toHaveBeenCalledWith('pi_existing_1', {
                customer: 'cus_1',
                payment_method: 'pm_1',
                metadata: {
                    paymentId: 'pay-1',
                    bookingId: 'bkg-1',
                    bookingReference: 'TRN-100',
                    travellerId: 'trv-1',
                    savedCardId: '',
                    correlationId: 'corr-1',
                },
            });
            expect(stripeMock.paymentIntents.confirm).toHaveBeenCalledWith('pi_existing_1', {
                payment_method: 'pm_1',
                off_session: true,
            });
            expect(res.status).toBe('CAPTURED');
            expect(res.requiresAction).toBe(false);
        });

        it('should skip confirm when updating existingPaymentIntentId that is already succeeded or canceled', async () => {
            stripeMock.paymentIntents.update.mockResolvedValueOnce({
                id: 'pi_done',
                client_secret: null,
                status: 'canceled',
            });

            const res = await provider.createPaymentIntent(
                createBaseIntentInput({
                    existingPaymentIntentId: 'pi_done',
                    stripePaymentMethodId: 'pm_1',
                }),
            );

            expect(stripeMock.paymentIntents.confirm).not.toHaveBeenCalled();
            expect(res.status).toBe('CANCELLED');
        });

        it('should return FAILED with AUTHENTICATION_FAILED on authentication_failed or card_not_supported card error', async () => {
            stripeMock.paymentIntents.create.mockRejectedValueOnce(
                createCardError({
                    declineCode: 'authentication_failed',
                    intentId: 'pi_auth_fail',
                    clientSecret: 'sec_auth',
                }),
            );

            const res = await provider.createPaymentIntent(createBaseIntentInput());

            expect(res).toEqual({
                provider: 'stripe',
                providerIntentId: 'pi_auth_fail',
                clientSecret: 'sec_auth',
                checkoutUrl: '',
                status: 'FAILED',
                requiresAction: false,
                declineCode: 'AUTHENTICATION_FAILED',
            });
        });

        it('should return FAILED with CARD_DECLINED on generic card error', async () => {
            stripeMock.paymentIntents.create.mockRejectedValueOnce(
                createCardError({
                    code: 'insufficient_funds',
                    intentId: 'pi_declined',
                }),
            );

            const res = await provider.createPaymentIntent(
                createBaseIntentInput({ existingPaymentIntentId: 'pi_fallback' }),
            );

            expect(res).toEqual({
                provider: 'stripe',
                providerIntentId: 'pi_declined',
                clientSecret: null,
                checkoutUrl: '',
                status: 'FAILED',
                requiresAction: false,
                declineCode: 'CARD_DECLINED',
            });
        });

        it('should throw PAYMENT_TEMPORARILY_UNAVAILABLE on non-card Stripe errors', async () => {
            stripeMock.paymentIntents.create.mockRejectedValueOnce(new Error('network_down'));

            try {
                await provider.createPaymentIntent(createBaseIntentInput());
                fail('Expected RpcException');
            } catch (err) {
                expect(err).toBeInstanceOf(RpcException);
                expect((err as RpcException).getError()).toEqual({
                    code: ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE,
                    message: 'PAYMENT_TEMPORARILY_UNAVAILABLE',
                });
            }
        });
    });

    describe('cancelPaymentIntent', () => {
        const baseCancelInput: CancelPaymentIntentInput = {
            paymentId: 'pay-1',
            bookingId: 'bkg-1',
            providerIntentId: 'pi_1',
            reason: 'USER_CANCELLED',
            amountPiasters: 5000,
        };

        it('should throw PAYMENT_TEMPORARILY_UNAVAILABLE when stripe client is null', async () => {
            const nullProvider = new StripePaymentProvider(
                null,
                configServiceMock as unknown as ConfigService,
            );

            await expect(nullProvider.cancelPaymentIntent(baseCancelInput)).rejects.toThrow(
                RpcException,
            );
        });

        it('should return cancelled=true and alreadyCaptured=false when providerIntentId is empty', async () => {
            const res = await provider.cancelPaymentIntent({
                ...baseCancelInput,
                providerIntentId: '',
            });

            expect(res).toEqual({ cancelled: true, alreadyCaptured: false });
            expect(stripeMock.paymentIntents.retrieve).not.toHaveBeenCalled();
        });

        it('should return alreadyCaptured=true with capturedAt when intent status is succeeded', async () => {
            jest.useFakeTimers().setSystemTime(new Date('2026-12-02T20:00:00.000Z'));
            stripeMock.paymentIntents.retrieve.mockResolvedValueOnce({ status: 'succeeded' });

            const res = await provider.cancelPaymentIntent(baseCancelInput);

            expect(res).toEqual({
                cancelled: false,
                alreadyCaptured: true,
                capturedAt: new Date('2026-12-02T20:00:00.000Z'),
            });
            expect(stripeMock.paymentIntents.cancel).not.toHaveBeenCalled();
        });

        it('should return cancelled=true without calling cancel when intent is already canceled', async () => {
            stripeMock.paymentIntents.retrieve.mockResolvedValueOnce({ status: 'canceled' });

            const res = await provider.cancelPaymentIntent(baseCancelInput);

            expect(res).toEqual({ cancelled: true, alreadyCaptured: false });
            expect(stripeMock.paymentIntents.cancel).not.toHaveBeenCalled();
        });

        it('should cancel active intent and return cancelled=true', async () => {
            stripeMock.paymentIntents.retrieve.mockResolvedValueOnce({ status: 'requires_capture' });
            stripeMock.paymentIntents.cancel.mockResolvedValueOnce({ id: 'pi_1', status: 'canceled' });

            const res = await provider.cancelPaymentIntent(baseCancelInput);

            expect(stripeMock.paymentIntents.cancel).toHaveBeenCalledWith('pi_1', {
                cancellation_reason: 'requested_by_customer',
            });
            expect(res).toEqual({ cancelled: true, alreadyCaptured: false });
        });

        it('should throw PAYMENT_TEMPORARILY_UNAVAILABLE when Stripe retrieve or cancel throws', async () => {
            stripeMock.paymentIntents.retrieve.mockRejectedValueOnce(new Error('stripe_error'));

            try {
                await provider.cancelPaymentIntent(baseCancelInput);
                fail('Expected RpcException');
            } catch (err) {
                expect(err).toBeInstanceOf(RpcException);
                expect((err as RpcException).getError()).toEqual({
                    code: ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE,
                    message: 'PAYMENT_TEMPORARILY_UNAVAILABLE',
                });
            }
        });
    });

    describe('createRefund', () => {
        const baseRefundInput: CreateRefundInput = {
            refundId: 'ref-1',
            paymentId: 'pay-1',
            bookingId: 'bkg-1',
            ticketId: 'tkt-1',
            providerIntentId: 'pi_1',
            amountPiasters: 2500,
            reason: 'requested_by_customer',
            idempotencyKey: 'idem-ref-1',
            metadata: { customKey: 'customVal' },
            currency: ''
        };

        it('should throw PAYMENT_TEMPORARILY_UNAVAILABLE when stripe client is null', async () => {
            const nullProvider = new StripePaymentProvider(
                null,
                configServiceMock as unknown as ConfigService,
            );

            await expect(nullProvider.createRefund(baseRefundInput)).rejects.toThrow(RpcException);
        });

        it('should throw VALIDATION_FAILED when providerIntentId is missing', async () => {
            try {
                await provider.createRefund({ ...baseRefundInput, providerIntentId: '' });
                fail('Expected RpcException');
            } catch (err) {
                expect(err).toBeInstanceOf(RpcException);
                expect((err as RpcException).getError()).toEqual({
                    code: ErrorCode.VALIDATION_FAILED,
                    message: 'MISSING_PROVIDER_INTENT_ID',
                });
            }
        });

        it('should create refund and map succeeded status to REFUNDED', async () => {
            stripeMock.refunds.create.mockResolvedValueOnce({
                id: 're_123',
                status: 'succeeded',
                failure_reason: null,
            });

            const res = await provider.createRefund(baseRefundInput);

            expect(stripeMock.refunds.create).toHaveBeenCalledWith(
                {
                    payment_intent: 'pi_1',
                    amount: 2500,
                    reason: 'requested_by_customer',
                    metadata: {
                        refundId: 'ref-1',
                        paymentId: 'pay-1',
                        bookingId: 'bkg-1',
                        ticketId: 'tkt-1',
                        customKey: 'customVal',
                    },
                },
                { idempotencyKey: 'idem-ref-1' },
            );
            expect(res).toEqual({
                provider: 'stripe',
                providerRefundId: 're_123',
                status: 'REFUNDED',
                failureReason: null,
            });
        });

        it('should map failed/canceled refund status to FAILED and pending to PENDING', async () => {
            stripeMock.refunds.create.mockResolvedValueOnce({
                id: 're_fail',
                status: 'failed',
                failure_reason: 'expired_or_canceled_charge',
            });

            const failedRes = await provider.createRefund(baseRefundInput);
            expect(failedRes).toEqual({
                provider: 'stripe',
                providerRefundId: 're_fail',
                status: 'FAILED',
                failureReason: 'expired_or_canceled_charge',
            });

            stripeMock.refunds.create.mockResolvedValueOnce({
                id: 're_pending',
                status: 'pending',
                failure_reason: null,
            });

            const pendingRes = await provider.createRefund(baseRefundInput);
            expect(pendingRes.status).toBe('PENDING');
        });

        it('should throw PAYMENT_TEMPORARILY_UNAVAILABLE when Stripe refunds.create throws', async () => {
            stripeMock.refunds.create.mockRejectedValueOnce(new Error('refund_failed'));

            try {
                await provider.createRefund(baseRefundInput);
                fail('Expected RpcException');
            } catch (err) {
                expect(err).toBeInstanceOf(RpcException);
                expect((err as RpcException).getError()).toEqual({
                    code: ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE,
                    message: 'PAYMENT_TEMPORARILY_UNAVAILABLE',
                });
            }
        });
    });
});