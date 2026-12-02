import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import Stripe from 'stripe';
import { Payment, PaymentStatus } from '../entities/payment.entity';
import { PaymentOutboxPublisher } from './payment-outbox.publisher';

@Injectable()
export class PaymentLifecycleService {
    private readonly logger = new Logger(PaymentLifecycleService.name);

    constructor(
        @InjectRepository(Payment)
        private readonly paymentRepo: Repository<Payment>,
        private readonly dataSource: DataSource,
        private readonly outboxPublisher: PaymentOutboxPublisher,
    ) { }

    async handleStripePaymentIntentEvent(event: Stripe.Event): Promise<void> {
        const intent = event.data?.object as Stripe.PaymentIntent | undefined;
        if (!intent?.id) {
            return;
        }

        const payment = await this.findPaymentByIntent(intent);
        if (!payment) {
            this.logger.warn(
                `No payment record found for Stripe event ${event.id} (${event.type}) and intent ${intent.id}`,
            );
            return;
        }

        await this.dataSource.transaction(async (manager) => {
            if (event.type === 'payment_intent.succeeded') {
                if (payment.status === PaymentStatus.CAPTURED) {
                    return;
                }
                payment.status = PaymentStatus.CAPTURED;
                payment.captured_at = payment.captured_at ?? new Date();
                payment.failure_reason = null;
                const saved = await manager.save(Payment, payment);

                await this.outboxPublisher.publish(
                    manager,
                    saved,
                    'payment.captured',
                    'payment.payment.captured',
                    intent.metadata?.correlationId ?? saved.booking_id,
                    event.id,
                    { stripeEventId: event.id, providerIntentId: intent.id },
                );
                return;
            }

            if (event.type === 'payment_intent.payment_failed') {
                if (payment.status === PaymentStatus.CAPTURED || payment.status === PaymentStatus.FAILED) {
                    return;
                }
                payment.status = PaymentStatus.FAILED;
                payment.failure_reason = intent.last_payment_error?.message ?? 'Payment failed';
                const saved = await manager.save(Payment, payment);

                await this.outboxPublisher.publish(
                    manager,
                    saved,
                    'payment.failed',
                    'payment.payment.failed',
                    intent.metadata?.correlationId ?? saved.booking_id,
                    event.id,
                    {
                        stripeEventId: event.id,
                        providerIntentId: intent.id,
                        reason: payment.failure_reason,
                    },
                );
                return;
            }

            if (event.type === 'payment_intent.canceled') {
                if (payment.status === PaymentStatus.CAPTURED || payment.status === PaymentStatus.CANCELLED) {
                    return;
                }
                payment.status = PaymentStatus.CANCELLED;
                payment.cancelled_at = payment.cancelled_at ?? new Date();
                const saved = await manager.save(Payment, payment);

                await this.outboxPublisher.publish(
                    manager,
                    saved,
                    'payment.cancelled',
                    'payment.payment.cancelled',
                    intent.metadata?.correlationId ?? saved.booking_id,
                    event.id,
                    { stripeEventId: event.id, providerIntentId: intent.id },
                );
            }
        });
    }

    private async findPaymentByIntent(intent: Stripe.PaymentIntent): Promise<Payment | null> {
        const paymentIdFromMeta = intent.metadata?.paymentId;
        if (paymentIdFromMeta) {
            const byId = await this.paymentRepo.findOne({ where: { id: paymentIdFromMeta } });
            if (byId) {
                return byId;
            }
        }
        return await this.paymentRepo.findOne({ where: { provider_intent_id: intent.id } });
    }
}