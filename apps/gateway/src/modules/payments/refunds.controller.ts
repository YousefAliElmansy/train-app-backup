import {
    Body,
    Controller,
    Headers,
    Inject,
    OnModuleInit,
    Param,
    ParseUUIDPipe,
    Post,
    Req,
    UseGuards,
    UsePipes,
    ValidationPipe,
} from '@nestjs/common';
import { ClientGrpc } from '@nestjs/microservices';
import { lastValueFrom } from 'rxjs';
import { Request } from 'express';
import { Metadata } from '@grpc/grpc-js';
import { randomUUID } from 'crypto';
import {
    DEFAULT_LANGUAGE,
    DomainError,
    EnvelopeContext,
    ErrorCode,
} from '@app/common';
import { CurrentUser, JwtAuthGuard, JwtPayload } from 'libs/auth/src';
import { PaymentRefundsGrpcService } from './interfaces/payment-refunds-grpc.interface';

@Controller('payments/refunds')
@UseGuards(JwtAuthGuard)
@UsePipes(
    new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
    }),
)
export class RefundsController implements OnModuleInit {
    private paymentRefundsService!: PaymentRefundsGrpcService;

    constructor(@Inject('PAYMENT_PACKAGE') private readonly client: ClientGrpc) { }

    onModuleInit() {
        this.paymentRefundsService =
            this.client.getService<PaymentRefundsGrpcService>('PaymentService');
    }

    private getContext(req: Request): EnvelopeContext {
        return (
            ((req as any).envelopeContext as EnvelopeContext | undefined) ?? {
                correlationId: '',
                language: DEFAULT_LANGUAGE,
            }
        );
    }

    private extractUserId(user?: JwtPayload & { userId?: string }): string {
        return user?.sub || user?.userId || '';
    }

    private buildMetadata(ctx: EnvelopeContext): Metadata {
        const metadata = new Metadata();
        if (ctx.correlationId) metadata.set('x-correlation-id', ctx.correlationId);
        if (ctx.language) metadata.set('accept-language', ctx.language);
        return metadata;
    }

    @Post(':refundId/retry')
    retryRefund(
        @Param('refundId', ParseUUIDPipe) refundId: string,
        @Headers('idempotency-key') idempotencyKey: string | undefined,
        @Body() body: { note?: string },
        @CurrentUser() user: JwtPayload,
        @Req() req: Request,
    ) {
        const operatorId = this.extractUserId(user);
        if (!operatorId) {
            throw new DomainError(ErrorCode.AUTH_UNAUTHORIZED);
        }

        const ctx = this.getContext(req);
        return lastValueFrom(
            this.paymentRefundsService.retryFailedRefund(
                {
                    refund_id: refundId,
                    operator_id: operatorId,
                    idempotency_key: idempotencyKey?.trim() || `retry:${refundId}:${randomUUID()}`,
                    correlation_id: ctx.correlationId || '',
                },
                this.buildMetadata(ctx),
            ),
        );
    }
}