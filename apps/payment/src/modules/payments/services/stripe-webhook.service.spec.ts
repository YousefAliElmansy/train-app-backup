import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import Stripe from 'stripe';
import { OutboxService } from 'libs/outbox/src';
import { ErrorCode } from '@app/common';
import {
    StripeWebhookEvent,
    StripeWebhookStatus,
} from '../entities/stripe-webhook-event.entity';
import { Payment, PaymentStatus } from '../entities/payment.entity';
import { Refund, RefundStatus } from '../entities/refund.entity';
import { RefundActorType, RefundAuditLog } from '../entities/refund-audit-log.entity';
import { PaymentLifecycleService } from './payment-lifecycle.service';
import { ConfirmSavedCardUseCase } from '../use-cases/confirm-saved-card.use-case';
import { StripeWebhookService } from './stripe-webhook.service';

describe('StripeWebhookService', () => {
    let service: StripeWebhookService;
    let stripeMock: {
        webhooks: { constructEvent: jest.Mock };
    };
    let configServiceMock: { get: jest.Mock };
    let dataSourceMock: {
        transaction: jest.Mock;
        getRepository: jest.Mock;
    };
    let outboxServiceMock: { emit: jest.Mock };
    let paymentLifecycleServiceMock: { handleStripePaymentIntentEvent: jest.Mock };
    let confirmSavedCardUseCaseMock: { execute: jest.Mock };

    let txWebhookRepoMock: {
        findOne: jest.Mock;
        create: jest.Mock;
        save: jest.Mock;
        createQueryBuilder: jest.Mock;
    };
    let txRefundRepoMock: {
        findOne: jest.Mock;
        find: jest.Mock;
        save: jest.Mock;
    };
    let txPaymentRepoMock: {
        findOne: jest.Mock;
        save: jest.Mock;
    };
    let txAuditRepoMock: {
        create: jest.Mock;
        save: jest.Mock;
    };
    let topRefundRepoMock: { findOne: jest.Mock };
    let topPaymentRepoMock: { findOne: jest.Mock };
    let newerEventQbMock: {
        where: jest.Mock;
        andWhere: jest.Mock;
        getOne: jest.Mock;
    };
    let txManagerMock: {
        findOne: jest.Mock;
        create: jest.Mock;
        save: jest.Mock;
        createQueryBuilder: jest.Mock;
        getRepository: jest.Mock;
    };

    const VALID_UUID = '550e8400-e29b-41d4-a716-446655440000';

    const createEvent = (
        type: string,
        objOverrides: Record<string, unknown> = {},
        eventOverrides: Partial<Stripe.Event> = {},
    ): Stripe.Event =>
        ({
            id: 'evt_test_1',
            type,
            created: 1733180000,
            livemode: false,
            data: {
                object: {
                    id: 'pi_test_1',
                    metadata: { correlationId: 'corr-1', paymentId: VALID_UUID },
                    ...objOverrides,
                },
            },
            ...eventOverrides,
        }) as unknown as Stripe.Event;

    const createRefund = (overrides: Partial<Refund> = {}): Refund =>
        ({
            id: 'ref-1',
            payment_id: 'pay-1',
            booking_id: 'bkg-1',
            ticket_id: 'tkt-1',
            traveller_id: 'trv-1',
            provider: 'stripe',
            provider_intent_id: 'pi_test_1',
            provider_refund_id: null,
            amount_piasters: 10000,
            currency: 'EGP',
            status: RefundStatus.PENDING,
            failure_reason: null,
            refunded_at: null,
            failed_at: null,
            ...overrides,
        }) as Refund;

    const createPayment = (overrides: Partial<Payment> = {}): Payment =>
        ({
            id: 'pay-1',
            booking_id: 'bkg-1',
            provider_intent_id: 'pi_test_1',
            amount_piasters: 10000,
            currency: 'EGP',
            status: PaymentStatus.CAPTURED,
            ...overrides,
        }) as Payment;

    beforeEach(() => {
        stripeMock = {
            webhooks: {
                constructEvent: jest.fn(),
            },
        };

        configServiceMock = {
            get: jest.fn((key: string, defaultVal?: unknown) => {
                if (key === 'payment.stripe.webhookSecret') return 'whsec_test_secret';
                return defaultVal;
            }),
        };

        newerEventQbMock = {
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            getOne: jest.fn().mockResolvedValue(null),
        };

        txWebhookRepoMock = {
            findOne: jest.fn().mockResolvedValue(null),
            create: jest.fn().mockImplementation((dto) => ({ ...dto })),
            save: jest.fn().mockImplementation(async (entity) => entity),
            createQueryBuilder: jest.fn().mockReturnValue(newerEventQbMock),
        };

        txRefundRepoMock = {
            findOne: jest.fn().mockResolvedValue(null),
            find: jest.fn().mockResolvedValue([]),
            save: jest.fn().mockImplementation(async (entity) => entity),
        };

        txPaymentRepoMock = {
            findOne: jest.fn().mockResolvedValue(null),
            save: jest.fn().mockImplementation(async (entity) => entity),
        };

        txAuditRepoMock = {
            create: jest.fn().mockImplementation((dto) => ({ ...dto })),
            save: jest.fn().mockImplementation(async (entity) => entity),
        };

        txManagerMock = {
            findOne: jest.fn().mockResolvedValue(null),
            create: jest.fn().mockImplementation((_Entity, dto) => ({ ...dto })),
            save: jest.fn().mockImplementation(async (_Entity, entity) => entity),
            createQueryBuilder: jest.fn().mockReturnValue(newerEventQbMock),
            getRepository: jest.fn((entity: unknown) => {
                if (entity === Refund) return txRefundRepoMock;
                if (entity === Payment) return txPaymentRepoMock;
                if (entity === RefundAuditLog) return txAuditRepoMock;
                return txWebhookRepoMock;
            }),
        };

        topRefundRepoMock = { findOne: jest.fn().mockResolvedValue(null) };
        topPaymentRepoMock = { findOne: jest.fn().mockResolvedValue(null) };

        dataSourceMock = {
            transaction: jest.fn().mockImplementation(async (cb: (mgr: typeof txManagerMock) => Promise<any>) =>
                cb(txManagerMock),
            ),
            getRepository: jest.fn((entity: unknown) => {
                if (entity === Refund) return topRefundRepoMock;
                if (entity === Payment) return topPaymentRepoMock;
                return txWebhookRepoMock;
            }),
        };

        outboxServiceMock = {
            emit: jest.fn().mockResolvedValue(undefined),
        };

        paymentLifecycleServiceMock = {
            handleStripePaymentIntentEvent: jest.fn().mockResolvedValue(undefined),
        };

        confirmSavedCardUseCaseMock = {
            execute: jest.fn().mockResolvedValue({ confirmed: true }),
        };

        service = new StripeWebhookService(
            stripeMock as unknown as Stripe,
            configServiceMock as unknown as ConfigService,
            dataSourceMock as unknown as DataSource,
            outboxServiceMock as unknown as OutboxService,
            paymentLifecycleServiceMock as unknown as PaymentLifecycleService,
            confirmSavedCardUseCaseMock as unknown as ConfirmSavedCardUseCase,
        );
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    describe('verifyAndParseEvent', () => {
        const rawBody = Buffer.from('{"id":"evt_1"}');

        it('should throw BadRequestException when rawBody is missing or empty', () => {
            expect(() => service.verifyAndParseEvent(undefined, 't=1,v1=abc')).toThrow(
                BadRequestException,
            );
            expect(() => service.verifyAndParseEvent(Buffer.alloc(0), 't=1,v1=abc')).toThrow(
                BadRequestException,
            );
        });

        it('should throw BadRequestException when signature header is missing', () => {
            try {
                service.verifyAndParseEvent(rawBody, undefined);
                fail('Expected BadRequestException');
            } catch (err) {
                expect(err).toBeInstanceOf(BadRequestException);
                expect((err as BadRequestException).getResponse()).toEqual({
                    code: ErrorCode.VALIDATION_FAILED,
                    message: 'Missing Stripe-Signature header',
                });
            }
        });

        it('should throw PAYMENT_PROVIDER_UNAVAILABLE when stripe client or webhookSecret is missing', () => {
            const unconfiguredService = new StripeWebhookService(
                null,
                configServiceMock as unknown as ConfigService,
                dataSourceMock as unknown as DataSource,
                outboxServiceMock as unknown as OutboxService,
                paymentLifecycleServiceMock as unknown as PaymentLifecycleService,
            );

            try {
                unconfiguredService.verifyAndParseEvent(rawBody, 't=1,v1=abc');
                fail('Expected BadRequestException');
            } catch (err) {
                expect(err).toBeInstanceOf(BadRequestException);
                expect((err as BadRequestException).getResponse()).toEqual({
                    code: ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE,
                    message: 'Stripe webhook verification is not configured',
                });
            }
        });

        it('should return constructed event when signature is valid and wrap errors on invalid signature', () => {
            const parsedEvent = createEvent('payment_intent.succeeded');
            stripeMock.webhooks.constructEvent.mockReturnValueOnce(parsedEvent);

            expect(service.verifyAndParseEvent(rawBody, 't=1,v1=valid')).toBe(parsedEvent);
            expect(stripeMock.webhooks.constructEvent).toHaveBeenCalledWith(
                rawBody,
                't=1,v1=valid',
                'whsec_test_secret',
            );

            stripeMock.webhooks.constructEvent.mockImplementationOnce(() => {
                throw new Error('No signatures found matching the expected signature');
            });

            try {
                service.verifyAndParseEvent(rawBody, 't=1,v1=bad');
                fail('Expected BadRequestException');
            } catch (err) {
                expect(err).toBeInstanceOf(BadRequestException);
                expect((err as BadRequestException).getResponse()).toEqual({
                    code: ErrorCode.VALIDATION_FAILED,
                    message:
                        'Invalid Stripe webhook signature: No signatures found matching the expected signature',
                });
            }
        });
    });

    describe('recordAndEnqueue', () => {
        it('should deduplicate already-recorded stripe_event_id', async () => {
            txManagerMock.findOne.mockResolvedValueOnce({ stripe_event_id: 'evt_test_1' });
            const event = createEvent('payment_intent.succeeded');

            const res = await service.recordAndEnqueue(event);

            expect(res).toEqual({
                accepted: true,
                eventId: 'evt_test_1',
                eventType: 'payment_intent.succeeded',
                deduplicated: true,
            });
            expect(outboxServiceMock.emit).not.toHaveBeenCalled();
            expect(paymentLifecycleServiceMock.handleStripePaymentIntentEvent).not.toHaveBeenCalled();
        });

        it('should mark stale out-of-order events as IGNORED and skip downstream sync', async () => {
            newerEventQbMock.getOne.mockResolvedValueOnce({ id: 'newer-webhook' });
            const event = createEvent('payment_intent.succeeded', {}, { created: 1000 });

            const res = await service.recordAndEnqueue(event);

            expect(res).toEqual({
                accepted: true,
                eventId: 'evt_test_1',
                eventType: 'payment_intent.succeeded',
                outOfOrderIgnored: true,
            });
            expect(txManagerMock.save).toHaveBeenCalledWith(
                StripeWebhookEvent,
                expect.objectContaining({
                    stripe_event_id: 'evt_test_1',
                    status: StripeWebhookStatus.IGNORED,
                    ignore_reason: 'out_of_order_stale_event',
                }),
            );
            expect(outboxServiceMock.emit).not.toHaveBeenCalled();
            expect(paymentLifecycleServiceMock.handleStripePaymentIntentEvent).not.toHaveBeenCalled();
        });

        it('should record event, emit outbox event with paymentId UUID, mark PROCESSED, and sync payment_intent events', async () => {
            const event = createEvent('payment_intent.succeeded', {
                id: 'pi_99',
                metadata: { paymentId: VALID_UUID, correlationId: 'corr-99' },
            });

            const res = await service.recordAndEnqueue(event);

            expect(res).toEqual({
                accepted: true,
                eventId: 'evt_test_1',
                eventType: 'payment_intent.succeeded',
            });
            expect(outboxServiceMock.emit).toHaveBeenCalledWith(
                txManagerMock,
                expect.objectContaining({
                    eventType: 'stripe.webhook.payment_intent.succeeded',
                    routingKey: 'payment.webhook.payment_intent.succeeded',
                    aggregateType: 'payment',
                    aggregateId: VALID_UUID,
                    headers: {
                        correlationId: 'corr-99',
                        causationId: 'evt_test_1',
                    },
                }),
            );
            expect(txManagerMock.save).toHaveBeenCalledWith(
                StripeWebhookEvent,
                expect.objectContaining({
                    status: StripeWebhookStatus.PROCESSED,
                    processed_at: expect.any(Date),
                }),
            );
            expect(paymentLifecycleServiceMock.handleStripePaymentIntentEvent).toHaveBeenCalledWith(
                event,
            );
        });

        it('should generate a UUID aggregateId when metadata paymentId is not a valid UUID and sync setup_intent.succeeded', async () => {
            const event = createEvent('setup_intent.succeeded', {
                id: 'seti_123',
                metadata: { paymentId: 'not-a-uuid', bookingId: 'bkg-123' },
            });

            await service.recordAndEnqueue(event);

            const emittedArg = outboxServiceMock.emit.mock.calls[0][1];
            expect(emittedArg.aggregateId).toMatch(
                /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
            );
            expect(emittedArg.headers.correlationId).toBe('bkg-123');
            expect(confirmSavedCardUseCaseMock.execute).toHaveBeenCalledWith({
                setupIntentId: 'seti_123',
            });
        });

        it('should swallow errors thrown during deferred confirmSavedCardUseCase execution', async () => {
            confirmSavedCardUseCaseMock.execute.mockRejectedValueOnce(new Error('card confirm fail'));
            const event = createEvent('setup_intent.succeeded', { id: 'seti_err' });

            await expect(service.recordAndEnqueue(event)).resolves.toEqual({
                accepted: true,
                eventId: 'evt_test_1',
                eventType: 'setup_intent.succeeded',
            });
        });
    });

    describe('handleStripeRefundEvent', () => {
        it('should warn and return when refund.created/updated matches no local Refund', async () => {
            topRefundRepoMock.findOne.mockResolvedValue(null);
            const event = createEvent('refund.updated', {
                id: 're_missing',
                payment_intent: 'pi_missing',
                status: 'succeeded',
                metadata: {},
            });

            await service.handleStripeRefundEvent(event);

            expect(dataSourceMock.transaction).not.toHaveBeenCalled();
        });

        it('should update refund to REFUNDED, mark parent Payment REFUNDED when full amount refunded, write audit log, and emit payment.refund.completed', async () => {
            jest.useFakeTimers().setSystemTime(new Date('2026-12-02T23:55:00.000Z'));
            const refund = createRefund({ status: RefundStatus.PROCESSING, amount_piasters: 10000 });
            const payment = createPayment({ id: 'pay-1', amount_piasters: 10000, status: PaymentStatus.CAPTURED });

            topRefundRepoMock.findOne.mockResolvedValueOnce(refund);
            txPaymentRepoMock.findOne.mockResolvedValueOnce(payment);
            txRefundRepoMock.find.mockResolvedValueOnce([
                { ...refund, status: RefundStatus.REFUNDED, amount_piasters: 10000 },
            ]);

            const event = createEvent('refund.updated', {
                id: 're_ok',
                payment_intent: { id: 'pi_test_1' },
                status: 'succeeded',
                metadata: { refundId: 'ref-1' },
            });

            await service.handleStripeRefundEvent(event);

            expect(refund.status).toBe(RefundStatus.REFUNDED);
            expect(refund.provider_refund_id).toBe('re_ok');
            expect(refund.failure_reason).toBeNull();
            expect(refund.refunded_at).toEqual(new Date('2026-12-02T23:55:00.000Z'));

            expect(payment.status).toBe(PaymentStatus.REFUNDED);
            expect(txPaymentRepoMock.save).toHaveBeenCalledWith(payment);

            expect(txAuditRepoMock.save).toHaveBeenCalledWith(
                expect.objectContaining({
                    refund_id: 'ref-1',
                    actor_type: RefundActorType.WEBHOOK,
                    actor_id: 'evt_test_1',
                    from_status: RefundStatus.PROCESSING,
                    to_status: RefundStatus.REFUNDED,
                    provider_refund_id: 're_ok',
                }),
            );

            expect(outboxServiceMock.emit).toHaveBeenCalledWith(
                txManagerMock,
                expect.objectContaining({
                    eventType: 'payment.refund.completed',
                    routingKey: 'payment.refund.completed',
                    aggregateType: 'refund',
                    aggregateId: 'ref-1',
                }),
            );
        });

        it('should mark refund FAILED and emit payment.refund.failed when stripe refund fails or is canceled', async () => {
            const refund = createRefund({ status: RefundStatus.PENDING });
            topRefundRepoMock.findOne.mockResolvedValueOnce(refund);

            const event = createEvent('refund.updated', {
                id: 're_fail',
                payment_intent: 'pi_test_1',
                status: 'failed',
                failure_reason: 'expired_card',
                metadata: {},
            });

            await service.handleStripeRefundEvent(event);

            expect(refund.status).toBe(RefundStatus.FAILED);
            expect(refund.failure_reason).toBe('expired_card');
            expect(refund.failed_at).toBeInstanceOf(Date);
            expect(outboxServiceMock.emit).toHaveBeenCalledWith(
                txManagerMock,
                expect.objectContaining({
                    eventType: 'payment.refund.failed',
                    routingKey: 'payment.refund.failed',
                    aggregateId: 'ref-1',
                }),
            );
        });

        it('should sync charge.refunded by updating latest refund and marking payment REFUNDED on full refund', async () => {
            const payment = createPayment({ id: 'pay-1', amount_piasters: 10000, status: PaymentStatus.CAPTURED });
            const latestRefund = createRefund({ status: RefundStatus.PROCESSING, amount_piasters: 10000 });

            topPaymentRepoMock.findOne.mockResolvedValueOnce(payment);
            txRefundRepoMock.findOne.mockResolvedValueOnce(latestRefund);

            const event = createEvent('charge.refunded', {
                id: 'ch_1',
                payment_intent: 'pi_test_1',
                refunded: true,
                amount_refunded: 10000,
            });

            await service.handleStripeRefundEvent(event);

            expect(latestRefund.status).toBe(RefundStatus.REFUNDED);
            expect(payment.status).toBe(PaymentStatus.REFUNDED);
            expect(txPaymentRepoMock.save).toHaveBeenCalledWith(payment);
            expect(outboxServiceMock.emit).toHaveBeenCalledWith(
                txManagerMock,
                expect.objectContaining({
                    eventType: 'payment.refund.completed',
                    aggregateId: 'ref-1',
                }),
            );
        });
    });
});