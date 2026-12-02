import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { OutboxEvent, OutboxStatus } from 'libs/outbox/src';
import { Ticket } from '../entities/ticket.entity';

export function mapTicketsForEventPayload(tickets: Ticket[]) {
    return tickets.map((t) => ({
        ticketNumber: t.ticketNumber,
        status: t.status,
        passengerIndex: t.passengerIndex,
        passengerName: `${t.passengerFirstName} ${t.passengerLastName}`.trim(),
        maskedNationalId: t.maskedNationalId,
        legIndex: t.legIndex,
        trainNumber: t.trainNumber,
        trainType: t.trainType,
        originStationName: t.originStationName,
        destinationStationName: t.destinationStationName,
        departureDate: t.departureDate,
        departureTime: t.departureTime,
        arrivalTime: t.arrivalTime,
        classCode: t.classCode,
        className: t.className,
        farePiasters: t.farePiasters,
        coachNumber: t.coachNumber,
        seatNumber: t.seatNumber,
        qrSignature: t.qrSignature,
    }));
}

@Injectable()
export class BookingOutboxHelper {
    async enqueueEvent(
        em: EntityManager,
        params: {
            eventType: string;
            aggregateId: string;
            payload: Record<string, any>;
            correlationId?: string;
        },
    ): Promise<void> {
        await em.save(
            OutboxEvent,
            em.create(OutboxEvent, {
                event_id: uuidv4(),
                event_type: params.eventType,
                event_version: 1,
                destination_exchange: 'enr.events',
                routing_key: params.eventType,
                aggregate_type: 'booking',
                aggregate_id: params.aggregateId,
                payload: params.payload,
                headers: { correlationId: params.correlationId ?? params.aggregateId },
                status: OutboxStatus.PENDING,
            }),
        );
    }
}