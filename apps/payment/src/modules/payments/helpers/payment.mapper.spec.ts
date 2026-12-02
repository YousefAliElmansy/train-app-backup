import { Payment, PaymentStatus } from '../entities/payment.entity';
import { mapProtoStatusToEntity, toPaymentProto } from './payment-proto.mapper';

describe('payment.mapper', () => {
    describe('mapProtoStatusToEntity', () => {
        it('should map CAPTURED, CANCELLED, and FAILED directly to PaymentStatus', () => {
            expect(mapProtoStatusToEntity('CAPTURED')).toBe(PaymentStatus.CAPTURED);
            expect(mapProtoStatusToEntity('CANCELLED')).toBe(PaymentStatus.CANCELLED);
            expect(mapProtoStatusToEntity('FAILED')).toBe(PaymentStatus.FAILED);
        });

        it('should map PENDING and REQUIRES_ACTION to PaymentStatus.PENDING', () => {
            expect(mapProtoStatusToEntity('PENDING')).toBe(PaymentStatus.PENDING);
            expect(mapProtoStatusToEntity('REQUIRES_ACTION')).toBe(PaymentStatus.PENDING);
        });
    });

    describe('toPaymentProto', () => {
        it('should map a full Payment entity to proto representation', () => {
            const expiresAt = new Date('2026-12-02T18:00:00.000Z');
            const payment = {
                id: 'pay-905',
                provider_intent_id: 'pi_905_abc',
                status: PaymentStatus.CAPTURED,
                checkout_url: 'https://checkout.stripe.com/c/pay_905',
                expires_at: expiresAt,
                client_secret: 'pi_905_secret_xyz',
                failure_reason: 'insufficient_funds',
            } as Payment;

            expect(toPaymentProto(payment)).toEqual({
                payment_id: 'pay-905',
                provider_intent_id: 'pi_905_abc',
                status: 'CAPTURED',
                checkout_url: 'https://checkout.stripe.com/c/pay_905',
                expires_at: '2026-12-02T18:00:00.000Z',
                client_secret: 'pi_905_secret_xyz',
                requires_action: false,
                decline_code: 'insufficient_funds',
            });
        });

        it('should map CANCELLED and REFUNDED statuses to CANCELLED and FAILED to FAILED', () => {
            expect(
                toPaymentProto({
                    id: 'pay-1',
                    status: PaymentStatus.CANCELLED,
                } as Payment).status,
            ).toBe('CANCELLED');

            expect(
                toPaymentProto({
                    id: 'pay-2',
                    status: PaymentStatus.REFUNDED,
                } as Payment).status,
            ).toBe('CANCELLED');

            expect(
                toPaymentProto({
                    id: 'pay-3',
                    status: PaymentStatus.FAILED,
                } as Payment).status,
            ).toBe('FAILED');
        });

        it('should default nullable or undefined fields to empty strings and PENDING status', () => {
            const payment = {
                id: 'pay-default',
                status: PaymentStatus.PENDING,
                provider_intent_id: null,
                checkout_url: null,
                expires_at: null,
                client_secret: null,
                failure_reason: null,
            } as unknown as Payment;

            expect(toPaymentProto(payment)).toEqual({
                payment_id: 'pay-default',
                provider_intent_id: '',
                status: 'PENDING',
                checkout_url: '',
                expires_at: '',
                client_secret: '',
                requires_action: false,
                decline_code: '',
            });
        });
    });
});