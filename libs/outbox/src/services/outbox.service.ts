import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { OutboxEvent, OutboxStatus } from '../entities/outbox-event.entity';

export interface CreateOutboxEventParams {
    eventType: string;
    eventVersion?: number;
    exchange?: string;
    routingKey: string;
    aggregateType: string;
    aggregateId: string;
    aggregateVersion?: number;
    payload: Record<string, any>;
    headers: {
        correlationId: string;
        causationId?: string;
        [key: string]: any;
    };
}

@Injectable()
export class OutboxService {
    async emit(manager: EntityManager, params: CreateOutboxEventParams): Promise<OutboxEvent> {
        const eventId = uuidv4();
        const event = manager.create(OutboxEvent, {
            event_id: eventId,
            event_type: params.eventType,
            event_version: params.eventVersion ?? 1,
            destination_exchange: params.exchange ?? null,
            routing_key: params.routingKey,
            aggregate_type: params.aggregateType,
            aggregate_id: params.aggregateId,
            aggregate_version: params.aggregateVersion ?? 1,
            payload: { ...params.payload, event_id: eventId, eventType: params.eventType },
            headers: params.headers,
            status: OutboxStatus.PENDING,
        });

        return await manager.save(OutboxEvent, event);
    }
}