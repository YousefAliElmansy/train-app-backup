export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');

export interface CreatePaymentIntentInput {
    paymentId: string;
    bookingId: string;
    bookingReference: string;
    travellerId: string;
    idempotencyKey: string;
    amountPiasters: number;
    currency: string;
    expiresAt: string;
    correlationId?: string;
    savedCardId?: string | null;
    stripeCustomerId?: string | null;
    stripePaymentMethodId?: string | null;
    existingPaymentIntentId?: string | null;
}

export interface CreatePaymentIntentResult {
    provider: 'stripe' | 'test-double';
    providerIntentId: string;
    clientSecret: string | null;
    checkoutUrl: string;
    status: 'PENDING' | 'REQUIRES_ACTION' | 'CAPTURED' | 'CANCELLED' | 'FAILED';
    requiresAction: boolean;
    declineCode?: string | null;
}

export interface CancelPaymentIntentInput {
    paymentId: string;
    bookingId: string;
    providerIntentId: string | null;
    reason?: string;
    amountPiasters: number;
}

export interface CancelPaymentIntentResult {
    cancelled: boolean;
    alreadyCaptured: boolean;
    capturedAt?: Date;
}

export interface CreateRefundInput {
    refundId: string;
    paymentId: string;
    bookingId: string;
    ticketId?: string | null;
    providerIntentId: string | null;
    amountPiasters: number;
    currency: string;
    idempotencyKey: string;
    reason?: 'requested_by_customer' | 'duplicate' | 'fraudulent';
    metadata?: Record<string, string>;
}

export interface CreateRefundResult {
    provider: 'stripe' | 'test-double';
    providerRefundId: string;
    status: 'PENDING' | 'REFUNDED' | 'FAILED';
    failureReason?: string | null;
}

export interface PaymentProvider {
    readonly name: 'stripe' | 'test-double';
    createPaymentIntent(input: CreatePaymentIntentInput): Promise<CreatePaymentIntentResult>;
    cancelPaymentIntent(input: CancelPaymentIntentInput): Promise<CancelPaymentIntentResult>;
    createRefund(input: CreateRefundInput): Promise<CreateRefundResult>;
}