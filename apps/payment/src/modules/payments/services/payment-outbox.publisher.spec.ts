import { EntityManager } from 'typeorm';
import { OutboxService } from 'libs/outbox/src';
import { Payment, PaymentStatus } from '../entities/payment.entity';
import { PaymentOutboxPublisher } from './payment-outbox.publisher';

describe('PaymentOutboxPublisher', () => {
    let publisher: PaymentOutboxPublisher;
    let outboxServiceMock: { emit: jest.Mock };
    let managerMock: Partial<EntityManager>;

    const createPayment = (overrides: Partial<Payment> = {}): Payment =>
        ({
            id: 'pay-700',
            booking_id: 'bkg-700',
            booking_reference: 'TRN-700',
            traveller_id: 'trv-700',
            provider: 'stripe',
            provider_intent_id: 'pi_700',
            amount_piasters: 15000,
            currency: 'EGP',
            status: PaymentStatus.CAPTURED,
            ...overrides,
        }) as Payment;

    beforeEach(() => {
        outboxServiceMock = {
            emit: jest.fn().mockResolvedValue(undefined),
        };
        managerMock = {};
        publisher = new PaymentOutboxPublisher(outboxServiceMock as unknown as OutboxService);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('should delegate to outboxService.emit with payment payload, headers, and default extraPayload', async () => {
        const payment = createPayment();

        await publisher.publish(
            managerMock as EntityManager,
            payment,
            'payment.captured',
            'payment.payment.captured',
            'corr-700',
            'cause-700',
        );

        expect(outboxServiceMock.emit).toHaveBeenCalledTimes(1);
        expect(outboxServiceMock.emit).toHaveBeenCalledWith(managerMock, {
            eventType: 'payment.captured',
            routingKey: 'payment.payment.captured',
            aggregateType: 'payment',
            aggregateId: 'pay-700',
            payload: {
                paymentId: 'pay-700',
                bookingId: 'bkg-700',
                bookingReference: 'TRN-700',
                travellerId: 'trv-700',
                provider: 'stripe',
                providerIntentId: 'pi_700',
                amountPiasters: 15000,
                currency: 'EGP',
                status: PaymentStatus.CAPTURED,
            },
            headers: {
                correlationId: 'corr-700',
                causationId: 'cause-700',
            },
        });
    });

    it('should merge extraPayload fields and allow overriding base payload properties if needed', async () => {
        const payment = createPayment();

        await publisher.publish(
            managerMock as EntityManager,
            payment,
            'payment.late_capture_detected',
            'payment.payment.late_capture_detected',
            'corr-701',
            'cause-701',
            {
                reason: 'BR-36',
                amountPiasters: 20000,
            },
        );

        expect(outboxServiceMock.emit).toHaveBeenCalledWith(managerMock, {
            eventType: 'payment.late_capture_detected',
            routingKey: 'payment.payment.late_capture_detected',
            aggregateType: 'payment',
            aggregateId: 'pay-700',
            payload: {
                paymentId: 'pay-700',
                bookingId: 'bkg-700',
                bookingReference: 'TRN-700',
                travellerId: 'trv-700',
                provider: 'stripe',
                providerIntentId: 'pi_700',
                amountPiasters: 20000,
                currency: 'EGP',
                status: PaymentStatus.CAPTURED,
                reason: 'BR-36',
            },
            headers: {
                correlationId: 'corr-701',
                causationId: 'cause-701',
            },
        });
    });
});