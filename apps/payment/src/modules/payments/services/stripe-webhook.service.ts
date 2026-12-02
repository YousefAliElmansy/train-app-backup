import { BadRequestException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import Stripe from 'stripe';
import { OutboxService } from 'libs/outbox/src';
import {
    StripeWebhookEvent,
    StripeWebhookStatus,
} from '../entities/stripe-webhook-event.entity';
import { PaymentLifecycleService } from './payment-lifecycle.service';
import { ConfirmSavedCardUseCase } from '../use-cases/confirm-saved-card.use-case';
import { ErrorCode } from '@app/common';
import { Payment, PaymentStatus } from '../entities/payment.entity';
import { Refund, RefundStatus } from '../entities/refund.entity';
import { RefundActorType, RefundAuditLog } from '../entities/refund-audit-log.entity';

export const STRIPE_CLIENT = Symbol('STRIPE_CLIENT');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface WebhookIngestResult {
    accepted: boolean;
    eventId: string;
    eventType: string;
    deduplicated?: boolean;
    outOfOrderIgnored?: boolean;
}

@Injectable()
export class StripeWebhookService {
    private readonly logger = new Logger(StripeWebhookService.name);
    private readonly webhookSecret: string;

    constructor(
        @Inject(STRIPE_CLIENT) private readonly stripe: Stripe | null,
        private readonly configService: ConfigService,
        private readonly dataSource: DataSource,
        private readonly outboxService: OutboxService,
        private readonly paymentLifecycleService: PaymentLifecycleService,
        @Optional() private readonly confirmSavedCardUseCase?: ConfirmSavedCardUseCase,
    ) {
        this.webhookSecret = this.configService.get<string>('payment.stripe.webhookSecret', '');
    }

    verifyAndParseEvent(rawBody: Buffer | undefined, signature: string | undefined): Stripe.Event {
        if (!rawBody || !Buffer.isBuffer(rawBody) || rawBody.length === 0) {
            throw new BadRequestException({
                code: ErrorCode.VALIDATION_FAILED,
                message: 'Missing raw request body for webhook signature verification',
            });
        }
        if (!signature) {
            throw new BadRequestException({
                code: ErrorCode.VALIDATION_FAILED,
                message: 'Missing Stripe-Signature header',
            });
        }
        if (!this.stripe || !this.webhookSecret) {
            throw new BadRequestException({
                code: ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE,
                message: 'Stripe webhook verification is not configured',
            });
        }

        try {
            return this.stripe.webhooks.constructEvent(rawBody, signature, this.webhookSecret);
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Invalid signature';
            this.logger.warn(`Stripe webhook signature verification failed: ${message}`);
            throw new BadRequestException({
                code: ErrorCode.VALIDATION_FAILED,
                message: `Invalid Stripe webhook signature: ${message}`,
            });
        }
    }

    async recordAndEnqueue(event: Stripe.Event): Promise<WebhookIngestResult> {
        const stripeObject = event.data?.object as { id?: string; metadata?: Record<string, any> } | undefined;
        const objectId = stripeObject?.id ?? null;
        const stripeCreatedAt = typeof event.created === 'number' ? event.created : null;
        const correlationId =
            (stripeObject?.metadata?.correlationId as string | undefined) ||
            (stripeObject?.metadata?.bookingId as string | undefined) ||
            (stripeObject?.metadata?.traveller_id as string | undefined) ||
            event.id;

        const txResult = await this.dataSource.transaction(async (manager) => {
            // 1. Deduplication by unique stripe_event_id
            const existingById = await manager.findOne(StripeWebhookEvent, {
                where: { stripe_event_id: event.id },
            });
            if (existingById) {
                return {
                    accepted: true,
                    eventId: event.id,
                    eventType: event.type,
                    deduplicated: true,
                    shouldSyncPayment: false,
                    shouldSyncRefund: false,
                    shouldConfirmSavedCard: false,
                };
            }

            // 2. Out-of-order protection: if a newer event for the same (object_id, event_type) was already processed
            if (objectId && stripeCreatedAt !== null) {
                const newerEvent = await manager
                    .createQueryBuilder(StripeWebhookEvent, 'w')
                    .where('w.object_id = :objectId', { objectId })
                    .andWhere('w.event_type = :eventType', { eventType: event.type })
                    .andWhere('w.stripe_created_at > :createdAt', { createdAt: stripeCreatedAt })
                    .andWhere('w.status = :status', { status: StripeWebhookStatus.PROCESSED })
                    .getOne();

                if (newerEvent) {
                    const ignoredRecord = manager.create(StripeWebhookEvent, {
                        stripe_event_id: event.id,
                        event_type: event.type,
                        object_id: objectId,
                        stripe_created_at: stripeCreatedAt,
                        livemode: Boolean(event.livemode),
                        status: StripeWebhookStatus.IGNORED,
                        ignore_reason: 'out_of_order_stale_event',
                        processed_at: new Date(),
                    });
                    await manager.save(StripeWebhookEvent, ignoredRecord);

                    this.logger.warn(
                        `Ignored out-of-order Stripe event ${event.id} (${event.type}) for object ${objectId}`,
                    );

                    return {
                        accepted: true,
                        eventId: event.id,
                        eventType: event.type,
                        outOfOrderIgnored: true,
                        shouldSyncPayment: false,
                        shouldSyncRefund: false,
                        shouldConfirmSavedCard: false,
                    };
                }
            }

            // 3. Record event first (Record -> ACK -> Process)
            const record = manager.create(StripeWebhookEvent, {
                stripe_event_id: event.id,
                event_type: event.type,
                object_id: objectId,
                stripe_created_at: stripeCreatedAt,
                livemode: Boolean(event.livemode),
                status: StripeWebhookStatus.RECEIVED,
            });
            await manager.save(StripeWebhookEvent, record);

            // 4. Emit internal Outbox event inside the same transaction with a valid UUID aggregateId
            const rawPaymentId = stripeObject?.metadata?.paymentId as string | undefined;
            const aggregateId =
                rawPaymentId && UUID_REGEX.test(rawPaymentId)
                    ? rawPaymentId
                    : randomUUID();

            await this.outboxService.emit(manager, {
                eventType: `stripe.webhook.${event.type}`,
                routingKey: `payment.webhook.${event.type}`,
                aggregateType: 'payment',
                aggregateId,
                payload: {
                    stripeEventId: event.id,
                    stripeEventType: event.type,
                    livemode: Boolean(event.livemode),
                    created: stripeCreatedAt,
                    objectId,
                    metadata: stripeObject?.metadata ?? {},
                },
                headers: {
                    correlationId,
                    causationId: event.id,
                },
            });

            record.status = StripeWebhookStatus.PROCESSED;
            record.processed_at = new Date();
            await manager.save(StripeWebhookEvent, record);

            return {
                accepted: true,
                eventId: event.id,
                eventType: event.type,
                shouldSyncPayment: event.type.startsWith('payment_intent.'),
                shouldSyncRefund:
                    event.type === 'refund.created' ||
                    event.type === 'refund.updated' ||
                    event.type === 'charge.refunded',
                shouldConfirmSavedCard: event.type === 'setup_intent.succeeded',
            };
        });

        if (txResult.shouldSyncPayment) {
            await this.paymentLifecycleService.handleStripePaymentIntentEvent(event);
        }

        if (txResult.shouldSyncRefund) {
            await this.handleStripeRefundEvent(event);
        }

        if (txResult.shouldConfirmSavedCard && objectId && this.confirmSavedCardUseCase) {
            try {
                await this.confirmSavedCardUseCase.execute({ setupIntentId: objectId });
            } catch (err) {
                const reason = err instanceof Error ? err.message : 'UNKNOWN_ERROR';
                this.logger.warn(
                    `Deferred saved card confirmation after webhook [${event.id}] for SetupIntent [${objectId}]: ${reason}`,
                );
            }
        }

        const {
            shouldSyncPayment: _s,
            shouldSyncRefund: _r,
            shouldConfirmSavedCard: _c,
            ...result
        } = txResult;
        return result;
    }

    async handleStripeRefundEvent(event: Stripe.Event): Promise<void> {
        const refundRepo = this.dataSource.getRepository(Refund);
        const paymentRepo = this.dataSource.getRepository(Payment);

        if (event.type === 'refund.created' || event.type === 'refund.updated') {
            const stripeRefund = event.data.object as Stripe.Refund;
            const refundIdFromMeta = stripeRefund.metadata?.refundId;
            const paymentIntentId =
                typeof stripeRefund.payment_intent === 'string'
                    ? stripeRefund.payment_intent
                    : stripeRefund.payment_intent?.id ?? null;

            const refund =
                (refundIdFromMeta
                    ? await refundRepo.findOne({ where: { id: refundIdFromMeta } })
                    : null) ??
                (await refundRepo.findOne({ where: { provider_refund_id: stripeRefund.id } })) ??
                (paymentIntentId
                    ? await refundRepo.findOne({
                        where: { provider_intent_id: paymentIntentId },
                        order: { created_at: 'DESC' },
                    })
                    : null);

            if (!refund) {
                this.logger.warn(
                    `No local Refund found for Stripe refund ${stripeRefund.id} (event ${event.id})`,
                );
                return;
            }

            await this.dataSource.transaction(async (em) => {
                const txRefundRepo = em.getRepository(Refund);
                const txPaymentRepo = em.getRepository(Payment);
                const txAuditRepo = em.getRepository(RefundAuditLog);

                const prevStatus = refund.status;
                let nextStatus: RefundStatus = refund.status;
                let failureReason: string | null = refund.failure_reason;

                if (stripeRefund.status === 'succeeded') {
                    nextStatus = RefundStatus.REFUNDED;
                    failureReason = null;
                    refund.refunded_at = refund.refunded_at ?? new Date();
                } else if (stripeRefund.status === 'failed' || stripeRefund.status === 'canceled') {
                    nextStatus = RefundStatus.FAILED;
                    failureReason = stripeRefund.failure_reason ?? 'Stripe refund failed or canceled';
                    refund.failed_at = refund.failed_at ?? new Date();
                } else if (stripeRefund.status === 'pending') {
                    nextStatus =
                        refund.status === RefundStatus.REFUNDED
                            ? RefundStatus.REFUNDED
                            : RefundStatus.PROCESSING;
                }

                refund.provider_refund_id = stripeRefund.id;
                refund.status = nextStatus;
                refund.failure_reason = failureReason;
                await txRefundRepo.save(refund);

                if (nextStatus === RefundStatus.REFUNDED) {
                    const payment = await txPaymentRepo.findOne({ where: { id: refund.payment_id } });
                    if (payment) {
                        const allRefunded = await txRefundRepo.find({
                            where: { payment_id: payment.id, status: RefundStatus.REFUNDED },
                        });
                        const totalRefunded = allRefunded.reduce((s, r) => s + r.amount_piasters, 0);
                        if (totalRefunded >= payment.amount_piasters) {
                            payment.status = PaymentStatus.REFUNDED;
                            await txPaymentRepo.save(payment);
                        }
                    }
                }

                await txAuditRepo.save(
                    txAuditRepo.create({
                        refund_id: refund.id,
                        actor_type: RefundActorType.WEBHOOK,
                        actor_id: event.id,
                        from_status: prevStatus,
                        to_status: nextStatus,
                        provider_refund_id: stripeRefund.id,
                        note: `Synced from Stripe event ${event.type} (status=${stripeRefund.status})`,
                        metadata: { stripeEventId: event.id, stripeRefundStatus: stripeRefund.status },
                    }),
                );

                if (nextStatus === RefundStatus.REFUNDED || nextStatus === RefundStatus.FAILED) {
                    const outboxEventType =
                        nextStatus === RefundStatus.FAILED
                            ? 'payment.refund.failed'
                            : 'payment.refund.completed';

                    await this.outboxService.emit(em, {
                        eventType: outboxEventType,
                        routingKey: outboxEventType,
                        aggregateType: 'refund',
                        aggregateId: refund.id,
                        payload: {
                            refundId: refund.id,
                            paymentId: refund.payment_id,
                            bookingId: refund.booking_id,
                            ticketId: refund.ticket_id,
                            travellerId: refund.traveller_id,
                            provider: refund.provider,
                            providerRefundId: refund.provider_refund_id,
                            amountPiasters: refund.amount_piasters,
                            currency: refund.currency,
                            status: refund.status,
                            failureReason: refund.failure_reason,
                            syncedFromWebhook: event.type,
                            occurredAt: new Date().toISOString(),
                        },
                        headers: {
                            correlationId: refund.booking_id,
                            causationId: event.id,
                        },
                    });
                }
            });
            return;
        }

        if (event.type === 'charge.refunded') {
            const charge = event.data.object as Stripe.Charge;
            const paymentIntentId =
                typeof charge.payment_intent === 'string'
                    ? charge.payment_intent
                    : charge.payment_intent?.id ?? null;

            const payment = paymentIntentId
                ? await paymentRepo.findOne({ where: { provider_intent_id: paymentIntentId } })
                : null;

            if (!payment) {
                return;
            }

            const amountRefundedPiasters = charge.amount_refunded ?? 0;
            const isFullRefund =
                Boolean(charge.refunded) || amountRefundedPiasters >= payment.amount_piasters;

            await this.dataSource.transaction(async (em) => {
                const txPaymentRepo = em.getRepository(Payment);
                const txRefundRepo = em.getRepository(Refund);
                const txAuditRepo = em.getRepository(RefundAuditLog);

                const latestRefund = await txRefundRepo.findOne({
                    where: { payment_id: payment.id },
                    order: { created_at: 'DESC' },
                });

                if (latestRefund && latestRefund.status !== RefundStatus.REFUNDED) {
                    const prevStatus = latestRefund.status;
                    latestRefund.status = RefundStatus.REFUNDED;
                    latestRefund.failure_reason = null;
                    latestRefund.refunded_at = latestRefund.refunded_at ?? new Date();
                    await txRefundRepo.save(latestRefund);

                    await txAuditRepo.save(
                        txAuditRepo.create({
                            refund_id: latestRefund.id,
                            actor_type: RefundActorType.WEBHOOK,
                            actor_id: event.id,
                            from_status: prevStatus,
                            to_status: RefundStatus.REFUNDED,
                            provider_refund_id: latestRefund.provider_refund_id,
                            note: `Synced from Stripe charge.refunded (amount_refunded=${amountRefundedPiasters})`,
                            metadata: {
                                stripeEventId: event.id,
                                chargeId: charge.id,
                                amountRefundedPiasters,
                            },
                        }),
                    );

                    await this.outboxService.emit(em, {
                        eventType: 'payment.refund.completed',
                        routingKey: 'payment.refund.completed',
                        aggregateType: 'refund',
                        aggregateId: latestRefund.id,
                        payload: {
                            refundId: latestRefund.id,
                            paymentId: latestRefund.payment_id,
                            bookingId: latestRefund.booking_id,
                            ticketId: latestRefund.ticket_id,
                            travellerId: latestRefund.traveller_id,
                            provider: latestRefund.provider,
                            providerRefundId: latestRefund.provider_refund_id,
                            amountPiasters: latestRefund.amount_piasters,
                            currency: latestRefund.currency,
                            status: latestRefund.status,
                            failureReason: null,
                            syncedFromWebhook: event.type,
                            occurredAt: new Date().toISOString(),
                        },
                        headers: {
                            correlationId: latestRefund.booking_id,
                            causationId: event.id,
                        },
                    });
                }

                if (isFullRefund && payment.status !== PaymentStatus.REFUNDED) {
                    payment.status = PaymentStatus.REFUNDED;
                    await txPaymentRepo.save(payment);
                }
            });
        }
    }
}