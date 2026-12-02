import { Inject, Injectable, Logger } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource, In } from 'typeorm';
import { OutboxService } from 'libs/outbox/src';
import { ErrorCode } from '@app/common';
import { Payment, PaymentStatus } from '../entities/payment.entity';
import { Refund, RefundStatus } from '../entities/refund.entity';
import { RefundActorType, RefundAuditLog } from '../entities/refund-audit-log.entity';
import { PAYMENT_PROVIDER, PaymentProvider } from '../providers/payment-provider.interface';

export interface CreateRefundParams {
    idempotencyKey: string;
    paymentId?: string | null;
    bookingId: string;
    ticketId?: string | null;
    travellerId?: string | null;
    providerIntentId?: string | null;
    amountPiasters: number;
    currency?: string;
    outcomeCode?: string | null;
    reason?: string | null;
    actorType?: RefundActorType;
    actorId?: string | null;
    correlationId?: string;
}

export interface CreateRefundOutput {
    refundId: string;
    status: RefundStatus;
    providerRefundId: string | null;
    amountPiasters: number;
    alreadyProcessed: boolean;
}

@Injectable()
export class CreateRefundUseCase {
    private readonly logger = new Logger(CreateRefundUseCase.name);

    constructor(
        private readonly dataSource: DataSource,
        private readonly outboxService: OutboxService,
        @Inject(PAYMENT_PROVIDER) private readonly paymentProvider: PaymentProvider,
    ) { }

    private fail(code: ErrorCode, grpc: GrpcStatus, message: string): never {
        throw new RpcException({ code: grpc, message: JSON.stringify({ code, message }) });
    }

    async execute(params: CreateRefundParams): Promise<CreateRefundOutput> {
        const idempotencyKey = params.idempotencyKey?.trim();
        if (!idempotencyKey || !params.bookingId || !Number.isInteger(params.amountPiasters) || params.amountPiasters <= 0) {
            this.fail(
                ErrorCode.VALIDATION_FAILED,
                GrpcStatus.INVALID_ARGUMENT,
                'Invalid refund parameters.',
            );
        }

        // 1. Check idempotency first
        const existingRefund = await this.dataSource.getRepository(Refund).findOne({
            where: { idempotency_key: idempotencyKey },
        });
        if (existingRefund) {
            return {
                refundId: existingRefund.id,
                status: existingRefund.status,
                providerRefundId: existingRefund.provider_refund_id,
                amountPiasters: existingRefund.amount_piasters,
                alreadyProcessed: true,
            };
        }

        // 2. Lock payment, validate limit, and create PENDING/PROCESSING refund inside transaction
        const prepared = await this.dataSource.transaction(async (em) => {
            const paymentRepo = em.getRepository(Payment);
            const refundRepo = em.getRepository(Refund);
            const auditRepo = em.getRepository(RefundAuditLog);

            const payment = params.paymentId
                ? await paymentRepo.findOne({ where: { id: params.paymentId } })
                : await paymentRepo.findOne({
                    where: { booking_id: params.bookingId },
                    order: { created_at: 'DESC' },
                });

            if (!payment) {
                this.fail(ErrorCode.NOT_FOUND, GrpcStatus.NOT_FOUND, 'Payment record not found.');
            }

            if (
                payment.status !== PaymentStatus.CAPTURED &&
                payment.status !== PaymentStatus.REFUNDED
            ) {
                this.fail(
                    ErrorCode.REFUND_NOT_ALLOWED,
                    GrpcStatus.FAILED_PRECONDITION,
                    `Payment status ${payment.status} does not allow refunds.`,
                );
            }

            const existingRefunds = await refundRepo.find({
                where: {
                    payment_id: payment.id,
                    status: In([RefundStatus.PENDING, RefundStatus.PROCESSING, RefundStatus.REFUNDED]),
                },
            });

            const alreadyCommittedPiasters = existingRefunds.reduce(
                (sum, r) => sum + r.amount_piasters,
                0,
            );

            if (alreadyCommittedPiasters + params.amountPiasters > payment.amount_piasters) {
                this.fail(
                    ErrorCode.REFUND_LIMIT_EXCEEDED,
                    GrpcStatus.FAILED_PRECONDITION,
                    'Refund amount exceeds captured payment amount.',
                );
            }

            const refund = refundRepo.create({
                idempotency_key: idempotencyKey,
                payment_id: payment.id,
                booking_id: params.bookingId,
                ticket_id: params.ticketId ?? null,
                traveller_id: params.travellerId ?? payment.traveller_id ?? null,
                provider: payment.provider || this.paymentProvider.name,
                provider_intent_id: params.providerIntentId ?? payment.provider_intent_id ?? null,
                provider_refund_id: null,
                amount_piasters: params.amountPiasters,
                currency: (params.currency || payment.currency || 'EGP').toUpperCase(),
                outcome_code: params.outcomeCode ?? null,
                reason: params.reason ?? 'ticket_cancelled',
                status: RefundStatus.PROCESSING,
                attempt_count: 1,
                failure_reason: null,
            });

            const savedRefund = await refundRepo.save(refund);

            await auditRepo.save(
                auditRepo.create({
                    refund_id: savedRefund.id,
                    actor_type: params.actorType ?? RefundActorType.SYSTEM,
                    actor_id: params.actorId ?? null,
                    from_status: null,
                    to_status: RefundStatus.PROCESSING,
                    provider_refund_id: null,
                    note: 'Refund initiated and locked for provider execution.',
                    metadata: {
                        bookingId: params.bookingId,
                        ticketId: params.ticketId ?? null,
                        amountPiasters: params.amountPiasters,
                    },
                }),
            );

            return { payment, refund: savedRefund };
        });

        // 3. Call payment provider outside DB lock
        let providerRefundId: string | null = null;
        let finalStatus: RefundStatus = RefundStatus.PENDING;
        let failureReason: string | null = null;

        try {
            const providerRes = await this.paymentProvider.createRefund({
                refundId: prepared.refund.id,
                paymentId: prepared.payment.id,
                bookingId: prepared.refund.booking_id,
                ticketId: prepared.refund.ticket_id,
                providerIntentId: prepared.refund.provider_intent_id,
                amountPiasters: prepared.refund.amount_piasters,
                currency: prepared.refund.currency,
                idempotencyKey: `refund:${prepared.refund.idempotency_key}`,
                metadata: {
                    refundId: prepared.refund.id,
                    bookingId: prepared.refund.booking_id,
                    ticketId: prepared.refund.ticket_id ?? '',
                },
            });

            providerRefundId = providerRes.providerRefundId;
            if (providerRes.status === 'REFUNDED') {
                finalStatus = RefundStatus.REFUNDED;
            } else if (providerRes.status === 'FAILED') {
                finalStatus = RefundStatus.FAILED;
                failureReason = providerRes.failureReason ?? 'Provider marked refund as failed';
            } else {
                finalStatus = RefundStatus.PENDING;
            }
        } catch (err) {
            failureReason = err instanceof Error ? err.message : 'Refund provider error';
            finalStatus = RefundStatus.FAILED;
            this.logger.warn(`Refund ${prepared.refund.id} failed at provider: ${failureReason}`);
        }

        // 4. Persist final state, audit log, and outbox event atomically
        const updated = await this.dataSource.transaction(async (em) => {
            const refundRepo = em.getRepository(Refund);
            const paymentRepo = em.getRepository(Payment);
            const auditRepo = em.getRepository(RefundAuditLog);

            const now = new Date();
            const currentRefund = await refundRepo.findOne({ where: { id: prepared.refund.id } });
            if (!currentRefund) {
                return prepared.refund;
            }

            const prevStatus = currentRefund.status;
            currentRefund.status = finalStatus;
            currentRefund.provider_refund_id = providerRefundId;
            currentRefund.failure_reason = failureReason;
            if (finalStatus === RefundStatus.REFUNDED) {
                currentRefund.refunded_at = now;
            } else if (finalStatus === RefundStatus.FAILED) {
                currentRefund.failed_at = now;
            }

            const saved = await refundRepo.save(currentRefund);

            if (finalStatus === RefundStatus.REFUNDED) {
                const allRefunded = await refundRepo.find({
                    where: { payment_id: prepared.payment.id, status: RefundStatus.REFUNDED },
                });
                const totalRefunded = allRefunded.reduce((acc, r) => acc + r.amount_piasters, 0);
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
                    actor_type: params.actorType ?? RefundActorType.SYSTEM,
                    actor_id: params.actorId ?? null,
                    from_status: prevStatus,
                    to_status: finalStatus,
                    provider_refund_id: providerRefundId,
                    note: failureReason ?? `Refund transitioned to ${finalStatus}`,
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
            providerRefundId: updated.provider_refund_id,
            amountPiasters: updated.amount_piasters,
            alreadyProcessed: false,
        };
    }
}