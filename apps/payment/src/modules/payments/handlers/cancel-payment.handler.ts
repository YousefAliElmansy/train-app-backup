import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Payment, PaymentStatus } from '../entities/payment.entity';
import { PAYMENT_PROVIDER, PaymentProvider } from '../providers/payment-provider.interface';
import { Inject } from '@nestjs/common';
import { PaymentOutboxPublisher } from '../services/payment-outbox.publisher';

export interface CancelPaymentCommand {
    booking_id: string;
    payment_id?: string;
    idempotency_key?: string;
    reason?: string;
    correlation_id?: string;
}

@Injectable()
export class CancelPaymentHandler {
    constructor(
        @InjectRepository(Payment)
        private readonly paymentRepo: Repository<Payment>,
        @Inject(PAYMENT_PROVIDER)
        private readonly provider: PaymentProvider,
        private readonly dataSource: DataSource,
        private readonly outboxPublisher: PaymentOutboxPublisher,
    ) { }

    async execute(input: CancelPaymentCommand) {
        const payment = await this.findPayment(input);
        if (!payment) {
            return {
                payment_id: input.payment_id || '',
                status: 'NOT_FOUND',
                already_captured: false,
                captured_at: '',
            };
        }

        if (payment.status === PaymentStatus.CAPTURED || payment.status === PaymentStatus.REFUNDED) {
            const capturedAt = payment.captured_at ?? new Date();
            if (!payment.captured_at) {
                payment.captured_at = capturedAt;
                await this.paymentRepo.save(payment);
            }
            return {
                payment_id: payment.id,
                status: 'ALREADY_CAPTURED',
                already_captured: true,
                captured_at: capturedAt.toISOString(),
            };
        }

        if (payment.status === PaymentStatus.CANCELLED) {
            return {
                payment_id: payment.id,
                status: 'CANCELLED',
                already_captured: false,
                captured_at: '',
            };
        }

        const cancelResult = await this.provider.cancelPaymentIntent({
            paymentId: payment.id,
            bookingId: payment.booking_id,
            providerIntentId: payment.provider_intent_id,
            reason: input.reason,
            amountPiasters: payment.amount_piasters,
        });

        if (cancelResult.alreadyCaptured) {
            const capturedAt = cancelResult.capturedAt ?? new Date();
            const updated = await this.dataSource.transaction(async (manager) => {
                payment.status = PaymentStatus.CAPTURED;
                payment.captured_at = capturedAt;
                const saved = await manager.save(Payment, payment);

                await this.outboxPublisher.publish(
                    manager,
                    saved,
                    'payment.late_capture_detected',
                    'payment.payment.late_capture_detected',
                    input.correlation_id ?? payment.booking_id,
                    saved.id,
                    { reason: input.reason ?? 'BR-36' },
                );
                return saved;
            });

            return {
                payment_id: updated.id,
                status: 'ALREADY_CAPTURED',
                already_captured: true,
                captured_at: capturedAt.toISOString(),
            };
        }

        const cancelledAt = new Date();
        await this.dataSource.transaction(async (manager) => {
            payment.status = PaymentStatus.CANCELLED;
            payment.cancelled_at = cancelledAt;
            const saved = await manager.save(Payment, payment);

            await this.outboxPublisher.publish(
                manager,
                saved,
                'payment.cancelled',
                'payment.payment.cancelled',
                input.correlation_id ?? payment.booking_id,
                saved.id,
                { reason: input.reason ?? 'CANCELLED' },
            );
        });

        return {
            payment_id: payment.id,
            status: 'CANCELLED',
            already_captured: false,
            captured_at: '',
        };
    }

    private async findPayment(input: CancelPaymentCommand): Promise<Payment | null> {
        if (input.payment_id) {
            const byId = await this.paymentRepo.findOne({ where: { id: input.payment_id } });
            if (byId) return byId;
        }
        return this.paymentRepo.findOne({
            where: { booking_id: input.booking_id },
            order: { created_at: 'DESC' },
        });
    }
}