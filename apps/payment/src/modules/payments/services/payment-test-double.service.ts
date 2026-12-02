import { Injectable, Logger } from '@nestjs/common';
import { v4 as uuidv4 } from 'uuid';

export interface StoredPaymentDouble {
    paymentId: string;
    providerIntentId: string;
    bookingId: string;
    bookingReference: string;
    travellerId: string;
    idempotencyKey: string;
    amountPiasters: number;
    currency: string;
    status: 'PENDING' | 'CAPTURED' | 'CANCELLED';
    checkoutUrl: string;
    expiresAt: string;
    capturedAt?: string;
}

@Injectable()
export class PaymentTestDoubleService {
    private readonly logger = new Logger(PaymentTestDoubleService.name);
    private readonly byIdempotencyKey = new Map<string, StoredPaymentDouble>();
    private readonly byBookingId = new Map<string, StoredPaymentDouble>();

    initiatePayment(input: {
        booking_id: string;
        booking_reference: string;
        traveller_id: string;
        idempotency_key: string;
        amount_piasters: number;
        currency: string;
        expires_at: string;
        correlation_id?: string;
    }) {
        const existing = this.byIdempotencyKey.get(input.idempotency_key);
        if (existing) {
            this.logger.log(
                `[Idempotent Hit] Returning existing payment ${existing.paymentId} for booking ${input.booking_id}`,
            );
            return this.toProto(existing);
        }

        const paymentId = uuidv4();
        const providerIntentId = `pi_mock_${paymentId.replace(/-/g, '').slice(0, 16)}`;
        const record: StoredPaymentDouble = {
            paymentId,
            providerIntentId,
            bookingId: input.booking_id,
            bookingReference: input.booking_reference,
            travellerId: input.traveller_id,
            idempotencyKey: input.idempotency_key,
            amountPiasters: input.amount_piasters,
            currency: input.currency || 'EGP',
            status: 'PENDING',
            checkoutUrl: `https://mock-pay.enr.gov.eg/checkout/${providerIntentId}`,
            expiresAt: input.expires_at,
        };

        this.byIdempotencyKey.set(input.idempotency_key, record);
        this.byBookingId.set(input.booking_id, record);

        this.logger.log(
            `[TestDouble] Initiated payment ${paymentId} for booking ${input.booking_id} (${input.amount_piasters} ${record.currency})`,
        );

        return this.toProto(record);
    }

    cancelPayment(input: {
        booking_id: string;
        payment_id?: string;
        idempotency_key?: string;
        reason?: string;
    }) {
        const record = this.byBookingId.get(input.booking_id);
        if (!record) {
            return {
                payment_id: input.payment_id || '',
                status: 'NOT_FOUND',
                already_captured: false,
                captured_at: '',
            };
        }

        // محاكاة سيناريو الدفع المتأخر (BR-36) عند الاختبار
        const isSimulatedLateCapture =
            record.status === 'CAPTURED' ||
            input.reason === 'SIMULATE_LATE_CAPTURE' ||
            record.amountPiasters % 100 === 99;

        if (isSimulatedLateCapture) {
            record.status = 'CAPTURED';
            record.capturedAt = record.capturedAt || new Date().toISOString();
            this.logger.warn(
                `[TestDouble][BR-36] Cancel requested for booking ${input.booking_id}, but payment ${record.paymentId} was ALREADY CAPTURED!`,
            );
            return {
                payment_id: record.paymentId,
                status: 'ALREADY_CAPTURED',
                already_captured: true,
                captured_at: record.capturedAt,
            };
        }

        record.status = 'CANCELLED';
        this.logger.log(
            `[TestDouble] Cancelled payment ${record.paymentId} for booking ${input.booking_id} (reason=${input.reason || 'N/A'})`,
        );

        return {
            payment_id: record.paymentId,
            status: 'CANCELLED',
            already_captured: false,
            captured_at: '',
        };
    }

    private toProto(r: StoredPaymentDouble) {
        return {
            payment_id: r.paymentId,
            provider_intent_id: r.providerIntentId,
            status: r.status,
            checkout_url: r.checkoutUrl,
            expires_at: r.expiresAt,
        };
    }
}