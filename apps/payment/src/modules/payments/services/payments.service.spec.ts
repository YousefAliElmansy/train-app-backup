import { ConfigService } from '@nestjs/config';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { Payment, PaymentStatus } from '../entities/payment.entity';
import { SavedCard } from '../entities/saved-card.entity';
import { CancelPaymentCommand, CancelPaymentHandler } from '../handlers/cancel-payment.handler';
import { PaymentProvider } from '../providers/payment-provider.interface';
import { PaymentOutboxPublisher } from './payment-outbox.publisher';
import { InitiatePaymentCommand, PaymentsService } from './payments.service';

describe('PaymentsService', () => {
    let service: PaymentsService;
    let paymentRepoMock: {
        findOne: jest.Mock;
        create: jest.Mock;
        save: jest.Mock;
    };
    let savedCardRepoMock: {
        findOne: jest.Mock;
    };
    let providerMock: {
        name: 'stripe' | 'test-double';
        createPaymentIntent: jest.Mock;
    };
    let managerMock: {
        save: jest.Mock;
    };
    let dataSourceMock: {
        transaction: jest.Mock;
    };
    let outboxPublisherMock: {
        publish: jest.Mock;
    };
    let cancelPaymentHandlerMock: {
        execute: jest.Mock;
    };
    let configServiceMock: {
        get: jest.Mock;
    };

    const baseCommand: InitiatePaymentCommand = {
        booking_id: 'bkg-10',
        booking_reference: 'TRN-10',
        traveller_id: 'trv-10',
        idempotency_key: 'idem-10',
        amount_piasters: 5000,
        currency: 'egp',
        expires_at: '2026-12-03T02:00:00.000Z',
        correlation_id: 'corr-10',
    };

    const createPayment = (overrides: Partial<Payment> = {}): Payment =>
        ({
            id: 'pay-10',
            booking_id: 'bkg-10',
            booking_reference: 'TRN-10',
            traveller_id: 'trv-10',
            provider: 'stripe',
            provider_intent_id: null,
            client_secret: null,
            checkout_url: null,
            failure_reason: null,
            captured_at: null,
            idempotency_key: 'idem-10',
            amount_piasters: 5000,
            currency: 'EGP',
            status: PaymentStatus.PENDING,
            expires_at: new Date('2026-12-03T02:00:00.000Z'),
            ...overrides,
        }) as Payment;

    const createCard = (overrides: Partial<SavedCard> = {}): SavedCard =>
        ({
            id: 'card-10',
            travellerId: 'trv-10',
            stripeCustomerId: 'cus_10',
            stripePaymentMethodId: 'pm_10',
            brand: 'visa',
            last4: '4242',
            expMonth: 12,
            expYear: 2029,
            ...overrides,
        }) as SavedCard;

    const expectRpcError = async (fn: () => Promise<unknown>, code: GrpcStatus, message: string) => {
        try {
            await fn();
            fail('Expected RpcException');
        } catch (err) {
            expect(err).toBeInstanceOf(RpcException);
            expect((err as RpcException).getError()).toEqual({ code, message });
        }
    };

    beforeEach(() => {
        paymentRepoMock = {
            findOne: jest.fn().mockResolvedValue(null),
            create: jest.fn().mockImplementation((dto) => ({ id: 'pay-10', ...dto })),
            save: jest.fn().mockImplementation(async (entity) => entity),
        };

        savedCardRepoMock = {
            findOne: jest.fn().mockResolvedValue(null),
        };

        providerMock = {
            name: 'stripe',
            createPaymentIntent: jest.fn().mockResolvedValue({
                provider: 'stripe',
                providerIntentId: 'pi_10',
                clientSecret: 'sec_10',
                checkoutUrl: 'https://checkout.test/pi_10',
                status: 'PENDING',
                requiresAction: false,
                declineCode: null,
            }),
        };

        managerMock = {
            save: jest.fn().mockImplementation(async (_Entity, entity) => entity),
        };

        dataSourceMock = {
            transaction: jest.fn().mockImplementation(async (cb: (mgr: typeof managerMock) => Promise<any>) =>
                cb(managerMock),
            ),
        };

        outboxPublisherMock = {
            publish: jest.fn().mockResolvedValue(undefined),
        };

        cancelPaymentHandlerMock = {
            execute: jest.fn().mockResolvedValue({
                payment_id: 'pay-10',
                status: 'CANCELLED',
                already_captured: false,
                captured_at: '',
            }),
        };

        configServiceMock = {
            get: jest.fn((_key: string, defaultVal?: unknown) => defaultVal ?? 'EGP'),
        };

        service = new PaymentsService(
            paymentRepoMock as unknown as Repository<Payment>,
            savedCardRepoMock as unknown as Repository<SavedCard>,
            providerMock as unknown as PaymentProvider,
            dataSourceMock as unknown as DataSource,
            outboxPublisherMock as unknown as PaymentOutboxPublisher,
            cancelPaymentHandlerMock as unknown as CancelPaymentHandler,
            configServiceMock as unknown as ConfigService,
        );
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    describe('validation', () => {
        it('should throw INVALID_ARGUMENT when idempotency_key is missing', async () => {
            await expectRpcError(
                () => service.initiatePayment({ ...baseCommand, idempotency_key: '' }),
                GrpcStatus.INVALID_ARGUMENT,
                'idempotency_key is required for initiatePayment',
            );
        });

        it('should throw INVALID_ARGUMENT when amount_piasters is zero, negative, or non-integer', async () => {
            await expectRpcError(
                () => service.initiatePayment({ ...baseCommand, amount_piasters: 0 }),
                GrpcStatus.INVALID_ARGUMENT,
                'amount_piasters must be a positive integer',
            );
            await expectRpcError(
                () => service.initiatePayment({ ...baseCommand, amount_piasters: 12.5 }),
                GrpcStatus.INVALID_ARGUMENT,
                'amount_piasters must be a positive integer',
            );
        });
    });

    describe('saved card validation', () => {
        it('should throw NOT_FOUND when saved card does not exist or belongs to another traveller', async () => {
            savedCardRepoMock.findOne.mockResolvedValueOnce(null);
            await expectRpcError(
                () => service.initiatePayment({ ...baseCommand, saved_card_id: 'card-missing' }),
                GrpcStatus.NOT_FOUND,
                'SAVED_CARD_NOT_FOUND',
            );

            savedCardRepoMock.findOne.mockResolvedValueOnce(
                createCard({ travellerId: 'other-traveller' }),
            );
            await expectRpcError(
                () => service.initiatePayment({ ...baseCommand, saved_card_id: 'card-10' }),
                GrpcStatus.NOT_FOUND,
                'SAVED_CARD_NOT_FOUND',
            );
        });

        it('should throw FAILED_PRECONDITION when saved card is expired', async () => {
            jest.useFakeTimers().setSystemTime(new Date('2026-12-02T23:59:00.000Z'));
            savedCardRepoMock.findOne.mockResolvedValueOnce(
                createCard({ expMonth: 11, expYear: 2026 }),
            );

            await expectRpcError(
                () => service.initiatePayment({ ...baseCommand, saved_card_id: 'card-10' }),
                GrpcStatus.FAILED_PRECONDITION,
                'SAVED_CARD_EXPIRED',
            );
        });
    });

    describe('idempotency & terminal states', () => {
        it('should return mapped proto immediately if payment with idempotency_key is already CAPTURED', async () => {
            const captured = createPayment({
                id: 'pay-captured-key',
                status: PaymentStatus.CAPTURED,
                provider_intent_id: 'pi_cap',
            });
            paymentRepoMock.findOne.mockResolvedValueOnce(captured);

            const res = await service.initiatePayment(baseCommand);

            expect(res.payment_id).toBe('pay-captured-key');
            expect(res.status).toBe('CAPTURED');
            expect(providerMock.createPaymentIntent).not.toHaveBeenCalled();
        });

        it('should return mapped proto immediately if booking payment is already CAPTURED or REFUNDED', async () => {
            const refunded = createPayment({
                id: 'pay-refunded',
                status: PaymentStatus.REFUNDED,
            });
            paymentRepoMock.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(refunded);

            const res = await service.initiatePayment(baseCommand);

            expect(res.payment_id).toBe('pay-refunded');
            expect(res.status).toBe('CANCELLED');
            expect(providerMock.createPaymentIntent).not.toHaveBeenCalled();
        });
    });

    describe('initiatePayment happy & edge paths', () => {
        it('should create new payment, call provider, persist finalized state, and publish payment.initiated', async () => {
            jest.useFakeTimers().setSystemTime(new Date('2026-12-02T23:00:00.000Z'));
            savedCardRepoMock.findOne.mockResolvedValueOnce(createCard());

            const res = await service.initiatePayment({
                ...baseCommand,
                saved_card_id: 'card-10',
                currency: undefined,
                expires_at: undefined,
            });

            expect(providerMock.createPaymentIntent).toHaveBeenCalledWith(
                expect.objectContaining({
                    bookingId: 'bkg-10',
                    bookingReference: 'TRN-10',
                    travellerId: 'trv-10',
                    idempotencyKey: 'pay:bkg-10',
                    amountPiasters: 5000,
                    currency: 'EGP',
                    expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
                    savedCardId: 'card-10',
                    stripeCustomerId: 'cus_10',
                    stripePaymentMethodId: 'pm_10',
                    existingPaymentIntentId: null,
                }),
            );

            expect(outboxPublisherMock.publish).toHaveBeenCalledTimes(1);
            expect(outboxPublisherMock.publish).toHaveBeenCalledWith(
                managerMock as unknown as EntityManager,
                expect.objectContaining({ status: PaymentStatus.PENDING, provider_intent_id: 'pi_10' }),
                'payment.initiated',
                'payment.payment.initiated',
                'corr-10',
                expect.any(String),
                { requiresAction: false },
            );

            expect(res).toMatchObject({
                provider_intent_id: 'pi_10',
                status: 'PENDING',
                checkout_url: 'https://checkout.test/pi_10',
                requires_action: false,
                decline_code: '',
            });
        });

        it('should update existing non-terminal payment and publish both payment.initiated and payment.captured when CAPTURED', async () => {
            jest.useFakeTimers().setSystemTime(new Date('2026-12-02T23:10:00.000Z'));
            const existing = createPayment({
                id: 'pay-existing',
                provider_intent_id: 'pi_prev',
                status: PaymentStatus.PENDING,
            });
            paymentRepoMock.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(existing);
            providerMock.createPaymentIntent.mockResolvedValueOnce({
                provider: 'stripe',
                providerIntentId: 'pi_prev',
                clientSecret: null,
                checkoutUrl: '',
                status: 'CAPTURED',
                requiresAction: false,
                declineCode: null,
            });

            const res = await service.initiatePayment(baseCommand);

            expect(providerMock.createPaymentIntent).toHaveBeenCalledWith(
                expect.objectContaining({ existingPaymentIntentId: 'pi_prev' }),
            );
            expect(existing.captured_at).toEqual(new Date('2026-12-02T23:10:00.000Z'));
            expect(outboxPublisherMock.publish).toHaveBeenCalledTimes(2);
            expect(outboxPublisherMock.publish).toHaveBeenNthCalledWith(
                1,
                managerMock as unknown as EntityManager,
                existing,
                'payment.initiated',
                'payment.payment.initiated',
                'corr-10',
                'pay-existing',
                { requiresAction: false },
            );
            expect(outboxPublisherMock.publish).toHaveBeenNthCalledWith(
                2,
                managerMock as unknown as EntityManager,
                existing,
                'payment.captured',
                'payment.payment.captured',
                'corr-10',
                'pay-existing',
                { requiresAction: false },
            );
            expect(res.status).toBe('CAPTURED');
        });

        it('should set failure_reason and publish payment.failed when provider returns FAILED', async () => {
            providerMock.createPaymentIntent.mockResolvedValueOnce({
                provider: 'stripe',
                providerIntentId: 'pi_fail',
                clientSecret: null,
                checkoutUrl: '',
                status: 'FAILED',
                requiresAction: false,
                declineCode: 'AUTHENTICATION_FAILED',
            });

            const res = await service.initiatePayment({
                ...baseCommand,
                correlation_id: undefined,
            });

            expect(outboxPublisherMock.publish).toHaveBeenCalledTimes(1);
            expect(outboxPublisherMock.publish).toHaveBeenCalledWith(
                managerMock as unknown as EntityManager,
                expect.objectContaining({
                    status: PaymentStatus.FAILED,
                    failure_reason: 'AUTHENTICATION_FAILED',
                }),
                'payment.failed',
                'payment.payment.failed',
                'bkg-10',
                expect.any(String),
                { reason: 'AUTHENTICATION_FAILED' },
            );
            expect(res.status).toBe('FAILED');
            expect(res.decline_code).toBe('AUTHENTICATION_FAILED');
        });
    });

    describe('cancelPayment', () => {
        it('should delegate cancelPayment to CancelPaymentHandler.execute', async () => {
            const cmd: CancelPaymentCommand = {
                booking_id: 'bkg-10',
                payment_id: 'pay-10',
                reason: 'USER_CANCELLED',
            };

            const res = await service.cancelPayment(cmd);

            expect(cancelPaymentHandlerMock.execute).toHaveBeenCalledWith(cmd);
            expect(res.status).toBe('CANCELLED');
        });
    });
});