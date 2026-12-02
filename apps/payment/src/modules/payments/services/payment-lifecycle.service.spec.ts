import { DataSource, EntityManager, Repository } from 'typeorm';
import Stripe from 'stripe';
import { Payment, PaymentStatus } from '../entities/payment.entity';
import { PaymentOutboxPublisher } from './payment-outbox.publisher';
import { PaymentLifecycleService } from './payment-lifecycle.service';

describe('PaymentLifecycleService', () => {
    let service: PaymentLifecycleService;
    let paymentRepoMock: { findOne: jest.Mock };
    let managerMock: { save: jest.Mock };
    let dataSourceMock: { transaction: jest.Mock };
    let outboxPublisherMock: { publish: jest.Mock };

    const createPayment = (overrides: Partial<Payment> = {}): Payment =>
        ({
            id: 'pay-500',
            booking_id: 'bkg-500',
            provider_intent_id: 'pi_500',
            status: PaymentStatus.PENDING,
            captured_at: null,
            cancelled_at: null,
            failure_reason: null,
            ...overrides,
        }) as Payment;

    const createEvent = (
        type: string,
        intentOverrides: Partial<Stripe.PaymentIntent> = {},
        eventId = 'evt_123',
    ): Stripe.Event =>
        ({
            id: eventId,
            type,
            data: {
                object: {
                    id: 'pi_500',
                    metadata: { correlationId: 'corr-500', paymentId: 'pay-500' },
                    ...intentOverrides,
                },
            },
        }) as unknown as Stripe.Event;

    beforeEach(() => {
        paymentRepoMock = {
            findOne: jest.fn(),
        };

        managerMock = {
            save: jest.fn().mockImplementation(async (_Entity, entity) => entity),
        };

        dataSourceMock = {
            transaction: jest.fn().mockImplementation(async (cb: (mgr: typeof managerMock) => Promise<void>) =>
                cb(managerMock),
            ),
        };

        outboxPublisherMock = {
            publish: jest.fn().mockResolvedValue(undefined),
        };

        service = new PaymentLifecycleService(
            paymentRepoMock as unknown as Repository<Payment>,
            dataSourceMock as unknown as DataSource,
            outboxPublisherMock as unknown as PaymentOutboxPublisher,
        );
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('should return early when intent id is missing', async () => {
        const event = {
            id: 'evt_no_id',
            type: 'payment_intent.succeeded',
            data: { object: {} },
        } as unknown as Stripe.Event;

        await service.handleStripePaymentIntentEvent(event);

        expect(paymentRepoMock.findOne).not.toHaveBeenCalled();
        expect(dataSourceMock.transaction).not.toHaveBeenCalled();
    });

    it('should return early when no matching payment record is found by metadata paymentId or provider_intent_id', async () => {
        paymentRepoMock.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(null);

        await service.handleStripePaymentIntentEvent(createEvent('payment_intent.succeeded'));

        expect(paymentRepoMock.findOne).toHaveBeenNthCalledWith(1, { where: { id: 'pay-500' } });
        expect(paymentRepoMock.findOne).toHaveBeenNthCalledWith(2, {
            where: { provider_intent_id: 'pi_500' },
        });
        expect(dataSourceMock.transaction).not.toHaveBeenCalled();
    });

    it('should fall back to provider_intent_id lookup when metadata paymentId is absent or not found', async () => {
        const payment = createPayment({ id: 'pay-resolved' });
        paymentRepoMock.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(payment);

        await service.handleStripePaymentIntentEvent(
            createEvent('payment_intent.succeeded', { metadata: {} }),
        );

        expect(paymentRepoMock.findOne).toHaveBeenNthCalledWith(1, {
            where: { provider_intent_id: 'pi_500' },
        });
        expect(managerMock.save).toHaveBeenCalledWith(
            Payment,
            expect.objectContaining({ status: PaymentStatus.CAPTURED }),
        );
        expect(outboxPublisherMock.publish).toHaveBeenCalledWith(
            managerMock as unknown as EntityManager,
            payment,
            'payment.captured',
            'payment.payment.captured',
            'bkg-500',
            'evt_123',
            { stripeEventId: 'evt_123', providerIntentId: 'pi_500' },
        );
    });

    it('should mark payment CAPTURED, set captured_at, clear failure_reason, and publish payment.captured on payment_intent.succeeded', async () => {
        jest.useFakeTimers().setSystemTime(new Date('2026-12-02T22:00:00.000Z'));
        const payment = createPayment({
            status: PaymentStatus.PENDING,
            captured_at: null,
            failure_reason: 'previous_error',
        });
        paymentRepoMock.findOne.mockResolvedValueOnce(payment);

        await service.handleStripePaymentIntentEvent(createEvent('payment_intent.succeeded'));

        expect(managerMock.save).toHaveBeenCalledWith(
            Payment,
            expect.objectContaining({
                status: PaymentStatus.CAPTURED,
                captured_at: new Date('2026-12-02T22:00:00.000Z'),
                failure_reason: null,
            }),
        );
        expect(outboxPublisherMock.publish).toHaveBeenCalledWith(
            managerMock as unknown as EntityManager,
            payment,
            'payment.captured',
            'payment.payment.captured',
            'corr-500',
            'evt_123',
            { stripeEventId: 'evt_123', providerIntentId: 'pi_500' },
        );
    });

    it('should skip updating or publishing on payment_intent.succeeded if payment is already CAPTURED', async () => {
        paymentRepoMock.findOne.mockResolvedValueOnce(
            createPayment({ status: PaymentStatus.CAPTURED }),
        );

        await service.handleStripePaymentIntentEvent(createEvent('payment_intent.succeeded'));

        expect(managerMock.save).not.toHaveBeenCalled();
        expect(outboxPublisherMock.publish).not.toHaveBeenCalled();
    });

    it('should mark payment FAILED with last_payment_error message and publish payment.failed on payment_intent.payment_failed', async () => {
        const payment = createPayment({ status: PaymentStatus.PENDING });
        paymentRepoMock.findOne.mockResolvedValueOnce(payment);

        await service.handleStripePaymentIntentEvent(
            createEvent('payment_intent.payment_failed', {
                last_payment_error: { message: 'Your card has insufficient funds.' } as Stripe.PaymentIntent.LastPaymentError,
            }),
        );

        expect(managerMock.save).toHaveBeenCalledWith(
            Payment,
            expect.objectContaining({
                status: PaymentStatus.FAILED,
                failure_reason: 'Your card has insufficient funds.',
            }),
        );
        expect(outboxPublisherMock.publish).toHaveBeenCalledWith(
            managerMock as unknown as EntityManager,
            payment,
            'payment.failed',
            'payment.payment.failed',
            'corr-500',
            'evt_123',
            {
                stripeEventId: 'evt_123',
                providerIntentId: 'pi_500',
                reason: 'Your card has insufficient funds.',
            },
        );
    });

    it('should default failure_reason to "Payment failed" when last_payment_error message is missing', async () => {
        const payment = createPayment({ status: PaymentStatus.PENDING });
        paymentRepoMock.findOne.mockResolvedValueOnce(payment);

        await service.handleStripePaymentIntentEvent(
            createEvent('payment_intent.payment_failed', { last_payment_error: null }),
        );

        expect(payment.failure_reason).toBe('Payment failed');
    });

    it('should skip payment_intent.payment_failed if payment is already CAPTURED or FAILED', async () => {
        paymentRepoMock.findOne.mockResolvedValueOnce(
            createPayment({ status: PaymentStatus.CAPTURED }),
        );
        await service.handleStripePaymentIntentEvent(createEvent('payment_intent.payment_failed'));

        paymentRepoMock.findOne.mockResolvedValueOnce(
            createPayment({ status: PaymentStatus.FAILED }),
        );
        await service.handleStripePaymentIntentEvent(createEvent('payment_intent.payment_failed'));

        expect(managerMock.save).not.toHaveBeenCalled();
        expect(outboxPublisherMock.publish).not.toHaveBeenCalled();
    });

    it('should mark payment CANCELLED, set cancelled_at, and publish payment.cancelled on payment_intent.canceled', async () => {
        jest.useFakeTimers().setSystemTime(new Date('2026-12-02T22:10:00.000Z'));
        const payment = createPayment({ status: PaymentStatus.PENDING, cancelled_at: null });
        paymentRepoMock.findOne.mockResolvedValueOnce(payment);

        await service.handleStripePaymentIntentEvent(createEvent('payment_intent.canceled'));

        expect(managerMock.save).toHaveBeenCalledWith(
            Payment,
            expect.objectContaining({
                status: PaymentStatus.CANCELLED,
                cancelled_at: new Date('2026-12-02T22:10:00.000Z'),
            }),
        );
        expect(outboxPublisherMock.publish).toHaveBeenCalledWith(
            managerMock as unknown as EntityManager,
            payment,
            'payment.cancelled',
            'payment.payment.cancelled',
            'corr-500',
            'evt_123',
            { stripeEventId: 'evt_123', providerIntentId: 'pi_500' },
        );
    });

    it('should skip payment_intent.canceled if payment is already CAPTURED or CANCELLED', async () => {
        paymentRepoMock.findOne.mockResolvedValueOnce(
            createPayment({ status: PaymentStatus.CAPTURED }),
        );
        await service.handleStripePaymentIntentEvent(createEvent('payment_intent.canceled'));

        paymentRepoMock.findOne.mockResolvedValueOnce(
            createPayment({ status: PaymentStatus.CANCELLED }),
        );
        await service.handleStripePaymentIntentEvent(createEvent('payment_intent.canceled'));

        expect(managerMock.save).not.toHaveBeenCalled();
        expect(outboxPublisherMock.publish).not.toHaveBeenCalled();
    });
});