import { Injectable, Logger } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { OutboxEvent, OutboxStatus } from 'libs/outbox/src';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { Ticket } from '../entities/ticket.entity';
import {
    BookingSagaOrchestratorHelper,
    mapTicketsForEventPayload,
} from '../helpers/booking-saga-orchestrator.helper';
import { TicketIssuanceHelper } from '../helpers/ticket-issuance.helper';

@Injectable()
export class PaymentCaptureHandler {
    private readonly logger = new Logger(PaymentCaptureHandler.name);

    constructor(
        private readonly dataSource: DataSource,
        private readonly sagaOrchestrator: BookingSagaOrchestratorHelper,
        private readonly ticketIssuance: TicketIssuanceHelper,
    ) { }

    async handle(booking: Booking, payload: Record<string, any>): Promise<void> {
        const paymentId = payload.paymentId ?? booking.paymentId;
        const amountPiasters = payload.amountPiasters ?? booking.totalPiasters ?? 0;
        const currency = payload.currency ?? booking.currency ?? 'EGP';

        if (booking.status === BookingStatus.CONFIRMED) {
            let tickets: Ticket[] = [];
            await this.dataSource.transaction(async (em) => {
                tickets = await this.ticketIssuance.issueTicketsForBookingInTx(em, booking.id);
                await this.enqueueConfirmedEvent(em, booking, paymentId, amountPiasters, currency, tickets);
            });
            this.logger.log(
                `Booking [${booking.id}] already CONFIRMED; ensured ${tickets.length} ticket(s) and enqueued booking.confirmed`,
            );
            return;
        }

        if (this.isExpiredOrTerminal(booking)) {
            await this.sagaOrchestrator.handleLatePaymentCapture({
                ...booking,
                paymentId,
                totalPiasters: amountPiasters,
                currency,
            });
            return;
        }

        if (booking.holdId) {
            const holdRes = await this.sagaOrchestrator.confirmHold(booking);
            if (!holdRes.confirmed) {
                this.logger.warn(
                    `Booking [${booking.id}] hold [${booking.holdId}] not confirmed (status=${holdRes.status}) -> BR-36 late payment flow`,
                );
                await this.sagaOrchestrator.handleLatePaymentCapture({
                    ...booking,
                    paymentId,
                    totalPiasters: amountPiasters,
                    currency,
                });
                return;
            }
        }

        let issuedTicketsCount = 0;
        await this.dataSource.transaction(async (em) => {
            await em.update(Booking, { id: booking.id }, { status: BookingStatus.CONFIRMED, paymentId });
            const tickets = await this.ticketIssuance.issueTicketsForBookingInTx(em, booking.id);
            issuedTicketsCount = tickets.length;
            await this.enqueueConfirmedEvent(em, booking, paymentId, amountPiasters, currency, tickets);
        });

        this.logger.log(
            `Booking [${booking.id}] transitioned to CONFIRMED with ${issuedTicketsCount} ticket(s)`,
        );
    }

    private isExpiredOrTerminal(booking: Booking): boolean {
        const expiredByTime = Boolean(booking.expiresAt && new Date(booking.expiresAt) <= new Date());
        const expiredByStatus =
            booking.status === BookingStatus.EXPIRED ||
            booking.status === BookingStatus.ABANDONED ||
            booking.status === BookingStatus.CANCELLED ||
            booking.status === BookingStatus.LATE_PAYMENT_REVIEW;
        return expiredByTime || expiredByStatus;
    }

    private async enqueueConfirmedEvent(
        em: EntityManager,
        booking: Booking,
        paymentId: string | null,
        amountPiasters: number,
        currency: string,
        tickets: Ticket[],
    ): Promise<void> {
        await em.save(
            OutboxEvent,
            em.create(OutboxEvent, {
                event_id: uuidv4(),
                event_type: 'booking.confirmed',
                event_version: 1,
                destination_exchange: 'enr.events',
                routing_key: 'booking.confirmed',
                aggregate_type: 'booking',
                aggregate_id: booking.id,
                payload: {
                    bookingId: booking.id,
                    bookingReference: booking.bookingReference,
                    travellerId: booking.travellerId,
                    holdId: booking.holdId,
                    paymentId,
                    amountPiasters,
                    currency,
                    ticketCount: tickets.length,
                    tickets: mapTicketsForEventPayload(tickets),
                },
                headers: { correlationId: booking.id },
                status: OutboxStatus.PENDING,
            }),
        );
    }
}