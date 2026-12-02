import { Inject, Injectable, Logger } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource } from 'typeorm';
import { OutboxService } from 'libs/outbox/src';
import { ErrorCode } from '@app/common';
import { Payment, PaymentStatus } from '../entities/payment.entity';
import { Refund, RefundStatus } from '../entities/refund.entity';
import { RefundActorType, RefundAuditLog } from '../entities/refund-audit-log.entity';
import { PAYMENT_PROVIDER, PaymentProvider } from '../providers/payment-provider.interface';

export interface RetryFailedRefundParams {
    refundId: string;
    actorType?: RefundActorType;
    actorId?: string | null;
    note?: string | null;
    correlationId?: string;
}

export interface RetryFailedRefundOutput {
    refundId: string;
    status: RefundStatus;
    attemptCount: number;
    providerRefundId: string | null;
    failureReason: string | null;
}

@Injectable()
export class RetryFailedRefundUseCase {
    private readonly logger = new Logger(RetryFailedRefundUseCase.name);

    constructor(
        private readonly dataSource: DataSource,
        private readonly outboxService: OutboxService,
        @Inject(PAYMENT_PROVIDER) private readonly paymentProvider: PaymentProvider,
    ) { }

    private fail(code: ErrorCode, grpc: GrpcStatus, message: string): never {
        throw new RpcException({ code: grpc, message: JSON.stringify({ code, message }) });
    }

    async execute(params: RetryFailedRefundParams): Promise<RetryFailedRefundOutput> {
        if (!params.refundId?.trim()) {
            this.fail(ErrorCode.VALIDATION_FAILED, GrpcStatus.INVALID_ARGUMENT, 'Missing refundId.');
        }

        const prepared = await this.dataSource.transaction(async (em) => {
            const refundRepo = em.getRepository(Refund);
            const paymentRepo = em.getRepository(Payment);
            const auditRepo = em.getRepository(RefundAuditLog);

            const refund = await refundRepo.findOne({ where: { id: params.refundId.trim() } });
            if (!refund) {
                this.fail(ErrorCode.REFUND_NOT_FOUND, GrpcStatus.NOT_FOUND, 'Refund record not found.');
            }

            if (refund.status === RefundStatus.REFUNDED) {
                this.fail(
                    ErrorCode.REFUND_INVALID_STATE,
                    GrpcStatus.FAILED_PRECONDITION,
                    'Refund is already completed and cannot be retried.',
                );
            }

            if (refund.status !== RefundStatus.FAILED && refund.status !== RefundStatus.PENDING) {
                this.fail(
                    ErrorCode.REFUND_INVALID_STATE,
                    GrpcStatus.FAILED_PRECONDITION,
                    `Refund in status "${refund.status}" cannot be retried.`,
                );
            }

            const payment = await paymentRepo.findOne({ where: { id: refund.payment_id } });
            if (!payment) {
                this.fail(ErrorCode.NOT_FOUND, GrpcStatus.NOT_FOUND, 'Associated payment not found.');
            }

            const prevStatus = refund.status;
            const nextAttempt = refund.attempt_count + 1;

            refund.status = RefundStatus.PROCESSING;
            refund.attempt_count = nextAttempt;
            refund.failure_reason = null;
            refund.failed_at = null;

            const savedRefund = await refundRepo.save(refund);

            await auditRepo.save(
                auditRepo.create({
                    refund_id: savedRefund.id,
                    actor_type: params.actorType ?? RefundActorType.OPERATOR,
                    actor_id: params.actorId ?? null,
                    from_status: prevStatus,
                    to_status: RefundStatus.PROCESSING,
                    provider_refund_id: savedRefund.provider_refund_id,
                    note: params.note ?? `Operator/system retry attempt #${nextAttempt} initiated.`,
                    metadata: { attemptCount: nextAttempt },
                }),
            );

            return { refund: savedRefund, payment, prevStatus, attemptCount: nextAttempt };
        });

        let providerRefundId: string | null = prepared.refund.provider_refund_id;
        let finalStatus: RefundStatus = RefundStatus.PENDING;
        let failureReason: string | null = null;

        try {
            const providerRes = await this.paymentProvider.createRefund({
                refundId: prepared.refund.id,
                paymentId: prepared.payment.id,
                bookingId: prepared.refund.booking_id,
                ticketId: prepared.refund.ticket_id,
                providerIntentId: prepared.refund.provider_intent_id ?? prepared.payment.provider_intent_id,
                amountPiasters: prepared.refund.amount_piasters,
                currency: prepared.refund.currency,
                idempotencyKey: `refund-retry:${prepared.refund.id}:attempt:${prepared.attemptCount}`,
                metadata: {
                    refundId: prepared.refund.id,
                    bookingId: prepared.refund.booking_id,
                    ticketId: prepared.refund.ticket_id ?? '',
                    retryAttempt: String(prepared.attemptCount),
                },
            });

            providerRefundId = providerRes.providerRefundId || providerRefundId;
            if (providerRes.status === 'REFUNDED') {
                finalStatus = RefundStatus.REFUNDED;
            } else if (providerRes.status === 'FAILED') {
                finalStatus = RefundStatus.FAILED;
                failureReason = providerRes.failureReason ?? 'Provider refund retry failed';
            } else {
                finalStatus = RefundStatus.PENDING;
            }
        } catch (err) {
            failureReason = err instanceof Error ? err.message : 'Refund retry failed';
            finalStatus = RefundStatus.FAILED;
            this.logger.warn(
                `Retry attempt #${prepared.attemptCount} failed for refund ${prepared.refund.id}: ${failureReason}`,
            );
        }

        const updated = await this.dataSource.transaction(async (em) => {
            const refundRepo = em.getRepository(Refund);
            const paymentRepo = em.getRepository(Payment);
            const auditRepo = em.getRepository(RefundAuditLog);

            const now = new Date();
            const current = await refundRepo.findOne({ where: { id: prepared.refund.id } });
            if (!current) {
                return prepared.refund;
            }

            current.status = finalStatus;
            current.provider_refund_id = providerRefundId;
            current.failure_reason = failureReason;
            if (finalStatus === RefundStatus.REFUNDED) {
                current.refunded_at = now;
                current.failed_at = null;
            } else if (finalStatus === RefundStatus.FAILED) {
                current.failed_at = now;
            }

            const saved = await refundRepo.save(current);

            if (finalStatus === RefundStatus.REFUNDED) {
                const allRefunded = await refundRepo.find({
                    where: { payment_id: prepared.payment.id, status: RefundStatus.REFUNDED },
                });
                const totalRefunded = allRefunded.reduce((sum, r) => sum + r.amount_piasters, 0);
                if (totalRefunded >= prepared.payment.amount_piasters) {
                    await paymentRepo.update(
                        { id: prepared.payment.id },
                        { status: PaymentStatus.REFUNDED },
                    );
                }
            }

            await auditRepo.save(
                auditRepo.create({
                    refund_id: saved.id,
                    actor_type: params.actorType ?? RefundActorType.OPERATOR,
                    actor_id: params.actorId ?? null,
                    from_status: RefundStatus.PROCESSING,
                    to_status: finalStatus,
                    provider_refund_id: providerRefundId,
                    note: failureReason ?? `Retry attempt #${prepared.attemptCount} result: ${finalStatus}`,
                    metadata: { attemptCount: prepared.attemptCount },
                }),
            );

            const eventType =
                finalStatus === RefundStatus.FAILED
                    ? 'payment.refund.failed'
                    : 'payment.refund.completed';

            await this.outboxService.emit(em, {
                eventType,
                routingKey: eventType,
                aggregateType: 'refund',
                aggregateId: saved.id,
                payload: {
                    refundId: saved.id,
                    paymentId: saved.payment_id,
                    bookingId: saved.booking_id,
                    ticketId: saved.ticket_id,
                    travellerId: saved.traveller_id,
                    provider: saved.provider,
                    providerRefundId: saved.provider_refund_id,
                    amountPiasters: saved.amount_piasters,
                    currency: saved.currency,
                    status: saved.status,
                    attemptCount: saved.attempt_count,
                    failureReason: saved.failure_reason,
                    occurredAt: now.toISOString(),
                },
                headers: {
                    correlationId: params.correlationId ?? saved.booking_id,
                },
            });

            return saved;
        });

        return {
            refundId: updated.id,
            status: updated.status,
            attemptCount: updated.attempt_count,
            providerRefundId: updated.provider_refund_id,
            failureReason: updated.failure_reason,
        };
    }
}