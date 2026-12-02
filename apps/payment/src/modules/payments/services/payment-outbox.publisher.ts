import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { OutboxService } from 'libs/outbox/src';
import { Payment } from '../entities/payment.entity';

@Injectable()
export class PaymentOutboxPublisher {
    constructor(private readonly outboxService: OutboxService) { }

    async publish(
        manager: EntityManager,
        payment: Payment,
        eventType: string,
        routingKey: string,
        correlationId: string,
        causationId: string,
        extraPayload: Record<string, any> = {},
    ): Promise<void> {
        await this.outboxService.emit(manager, {
            eventType,
            routingKey,
            aggregateType: 'payment',
            aggregateId: payment.id,
            payload: {
                paymentId: payment.id,
                bookingId: payment.booking_id,
                bookingReference: payment.booking_reference,
                travellerId: payment.traveller_id,
                provider: payment.provider,
                providerIntentId: payment.provider_intent_id,
                amountPiasters: payment.amount_piasters,
                currency: payment.currency,
                status: payment.status,
                ...extraPayload,
            },
            headers: {
                correlationId,
                causationId,
            },
        });
    }
}