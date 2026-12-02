import { Controller, Headers, HttpCode, Post, Req } from '@nestjs/common';
import { GrpcMethod } from '@nestjs/microservices';
import { Request } from 'express';
import { PaymentsService } from './services/payments.service';
import { StripeWebhookService } from './services/stripe-webhook.service';
import { RetryFailedRefundUseCase } from './use-cases/retry-failed-refund.use-case';
import { RefundActorType } from './entities/refund-audit-log.entity';

@Controller('webhooks')
export class PaymentsController {
    constructor(
        private readonly paymentsService: PaymentsService,
        private readonly stripeWebhookService: StripeWebhookService,
        private readonly retryFailedRefundUseCase: RetryFailedRefundUseCase,
    ) { }

    @GrpcMethod('PaymentService', 'InitiatePayment')
    initiatePayment(data: any) {
        return this.paymentsService.initiatePayment(data);
    }

    @GrpcMethod('PaymentService', 'CancelPayment')
    cancelPayment(data: any) {
        return this.paymentsService.cancelPayment(data);
    }

    @GrpcMethod('PaymentService', 'RetryFailedRefund')
    retryFailedRefund(data: {
        refundId?: string;
        refund_id?: string;
        operatorId?: string;
        operator_id?: string;
        actorId?: string;
        actor_id?: string;
        idempotencyKey?: string;
        idempotency_key?: string;
        note?: string;
        correlationId?: string;
        correlation_id?: string;
    }) {
        const refundId = data?.refundId ?? data?.refund_id ?? '';
        const actorId =
            data?.operatorId ??
            data?.operator_id ??
            data?.actorId ??
            data?.actor_id ??
            null;

        return this.retryFailedRefundUseCase.execute({
            refundId,
            actorType: RefundActorType.OPERATOR,
            actorId,
            note: data?.note ?? null,
            correlationId: data?.correlationId ?? data?.correlation_id,
        });
    }

    @Post('stripe')
    @HttpCode(200)
    async handleStripeWebhook(
        @Req() req: Request & { rawBody?: Buffer },
        @Headers('stripe-signature') signature: string | undefined,
    ) {
        const event = this.stripeWebhookService.verifyAndParseEvent(req.rawBody, signature);
        const result = await this.stripeWebhookService.recordAndEnqueue(event);
        return { received: true, ...result };
    }
}