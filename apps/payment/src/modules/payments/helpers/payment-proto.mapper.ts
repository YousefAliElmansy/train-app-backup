import { Payment, PaymentStatus } from '../entities/payment.entity';

export type ProviderIntentStatus =
    | 'PENDING'
    | 'REQUIRES_ACTION'
    | 'CAPTURED'
    | 'CANCELLED'
    | 'FAILED';

export function mapProtoStatusToEntity(status: ProviderIntentStatus): PaymentStatus {
    if (status === 'CAPTURED') return PaymentStatus.CAPTURED;
    if (status === 'CANCELLED') return PaymentStatus.CANCELLED;
    if (status === 'FAILED') return PaymentStatus.FAILED;
    return PaymentStatus.PENDING;
}

export function toPaymentProto(payment: Payment) {
    const protoStatus =
        payment.status === PaymentStatus.CAPTURED
            ? 'CAPTURED'
            : payment.status === PaymentStatus.CANCELLED || payment.status === PaymentStatus.REFUNDED
                ? 'CANCELLED'
                : payment.status === PaymentStatus.FAILED
                    ? 'FAILED'
                    : 'PENDING';

    return {
        payment_id: payment.id,
        provider_intent_id: payment.provider_intent_id ?? '',
        status: protoStatus,
        checkout_url: payment.checkout_url ?? '',
        expires_at: payment.expires_at ? payment.expires_at.toISOString() : '',
        client_secret: payment.client_secret ?? '',
        requires_action: false,
        decline_code: payment.failure_reason ?? '',
    };
}