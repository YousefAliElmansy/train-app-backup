import { Injectable, Logger } from '@nestjs/common';
import {
    CancelPaymentIntentInput,
    CancelPaymentIntentResult,
    CreatePaymentIntentInput,
    CreatePaymentIntentResult,
    CreateRefundInput,
    CreateRefundResult,
    PaymentProvider,
} from './payment-provider.interface';

@Injectable()
export class TestDoublePaymentProvider implements PaymentProvider {
    readonly name = 'test-double' as const;
    private readonly logger = new Logger(TestDoublePaymentProvider.name);

    async createPaymentIntent(input: CreatePaymentIntentInput): Promise<CreatePaymentIntentResult> {
        const providerIntentId = `pi_mock_${input.paymentId.replace(/-/g, '').slice(0, 16)}`;
        this.logger.log(
            `[TestDouble] Created payment intent ${providerIntentId} for booking ${input.bookingId}`,
        );

        return {
            provider: 'test-double',
            providerIntentId,
            clientSecret: `seti_mock_secret_${input.paymentId.replace(/-/g, '').slice(0, 16)}`,
            checkoutUrl: `https://mock-pay.enr.gov.eg/checkout/${providerIntentId}`,
            status: 'PENDING',
            requiresAction: false,
            declineCode: null,
        };
    }

    async cancelPaymentIntent(input: CancelPaymentIntentInput): Promise<CancelPaymentIntentResult> {
        const isSimulatedLateCapture =
            input.reason === 'SIMULATE_LATE_CAPTURE' ||
            input.amountPiasters % 100 === 99;

        if (isSimulatedLateCapture) {
            this.logger.warn(
                `[TestDouble][BR-36] Late capture simulated for booking ${input.bookingId} (payment ${input.paymentId})`,
            );
            return {
                cancelled: false,
                alreadyCaptured: true,
                capturedAt: new Date(),
            };
        }

        return {
            cancelled: true,
            alreadyCaptured: false,
        };
    }

    async createRefund(input: CreateRefundInput): Promise<CreateRefundResult> {
        const providerRefundId = `re_mock_${input.refundId.replace(/-/g, '').slice(0, 16)}`;
        const shouldSimulateFailure =
            input.metadata?.simulateFailure === 'true' ||
            input.amountPiasters % 100 === 98;

        if (shouldSimulateFailure) {
            this.logger.warn(
                `[TestDouble] Simulated refund failure (${providerRefundId}) for refund ${input.refundId}`,
            );
            return {
                provider: 'test-double',
                providerRefundId,
                status: 'FAILED',
                failureReason: 'Simulated refund failure in test-double provider',
            };
        }

        this.logger.log(
            `[TestDouble] Created refund ${providerRefundId} (${input.amountPiasters} piasters) for payment ${input.paymentId}`,
        );

        return {
            provider: 'test-double',
            providerRefundId,
            status: 'REFUNDED',
            failureReason: null,
        };
    }
}