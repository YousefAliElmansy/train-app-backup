import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { Ticket, TicketRefundStatus, TicketStatus } from '../entities/ticket.entity';
import { BookingSagaOrchestratorHelper } from '../helpers/booking-saga-orchestrator.helper';

@Injectable()
export class PaymentFailureAndRefundHandler {
    private readonly logger = new Logger(PaymentFailureAndRefundHandler.name);

    constructor(
        private readonly dataSource: DataSource,
        private readonly sagaOrchestrator: BookingSagaOrchestratorHelper,
    ) { }

    async handlePaymentFailed(booking: Booking, payload: Record<string, any>): Promise<void> {
        if (booking.status === BookingStatus.CONFIRMED || booking.status === BookingStatus.CANCELLED) {
            return;
        }

        const stillLive = !booking.expiresAt || new Date(booking.expiresAt) > new Date();
        if (stillLive && booking.status === BookingStatus.AWAITING_PAYMENT) {
            this.logger.warn(
                `Payment failed for booking [${booking.id}] (reason=${payload.reason ?? 'DECLINED'}); keeping hold live for retry`,
            );
            return;
        }

        await this.sagaOrchestrator.compensateAndCancel(
            booking,
            payload.reason ? `PAYMENT_FAILED: ${payload.reason}` : 'PAYMENT_FAILED',
            BookingStatus.CANCELLED,
        );
        this.logger.log(`Booking [${booking.id}] cancelled after payment failure`);
    }

    async handlePaymentCancelled(booking: Booking): Promise<void> {
        if (booking.status === BookingStatus.CONFIRMED || booking.status === BookingStatus.CANCELLED) {
            return;
        }

        await this.sagaOrchestrator.compensateAndCancel(
            booking,
            'PAYMENT_CANCELLED',
            BookingStatus.CANCELLED,
        );
        this.logger.log(`Booking [${booking.id}] cancelled due to payment cancellation`);
    }

    async handleRefundCompleted(booking: Booking, payload: Record<string, any>): Promise<void> {
        const refundDateCairo = this.formatCairoDateLabel(payload.occurredAt);
        const refundAmountPiasters =
            typeof payload.amountPiasters === 'number' ? payload.amountPiasters : undefined;

        await this.dataSource.transaction(async (em) => {
            const ticketRepo = em.getRepository(Ticket);
            if (payload.ticketId) {
                const updatePayload: Partial<Ticket> = {
                    refundStatus: TicketRefundStatus.REFUNDED,
                    refundDateCairo,
                    refundDelayCode: null,
                };
                if (refundAmountPiasters !== undefined) {
                    updatePayload.refundAmountPiasters = refundAmountPiasters;
                }
                await ticketRepo.update({ id: payload.ticketId }, updatePayload);
            } else {
                await ticketRepo.update(
                    { bookingId: booking.id, status: TicketStatus.CANCELLED },
                    {
                        refundStatus: TicketRefundStatus.REFUNDED,
                        refundDateCairo,
                        refundDelayCode: null,
                    },
                );
            }
        });

        this.logger.log(
            `Updated ticket refund status to REFUNDED (${refundDateCairo}) for booking [${booking.id}]`,
        );
    }

    async handleRefundFailed(booking: Booking, payload: Record<string, any>): Promise<void> {
        const delayCode =
            typeof payload.failureReason === 'string' && payload.failureReason.trim().length > 0
                ? payload.failureReason.trim().slice(0, 64)
                : 'REFUND_FAILED';

        await this.dataSource.transaction(async (em) => {
            const ticketRepo = em.getRepository(Ticket);
            if (payload.ticketId) {
                await ticketRepo.update(
                    { id: payload.ticketId },
                    {
                        refundStatus: TicketRefundStatus.PENDING,
                        refundDateCairo: 'Pending',
                        refundDelayCode: delayCode,
                    },
                );
            } else {
                await ticketRepo.update(
                    { bookingId: booking.id, status: TicketStatus.CANCELLED },
                    {
                        refundStatus: TicketRefundStatus.PENDING,
                        refundDateCairo: 'Pending',
                        refundDelayCode: delayCode,
                    },
                );
            }
        });

        this.logger.warn(
            `Marked ticket refund status PENDING with delayCode [${delayCode}] for booking [${booking.id}]`,
        );
    }

    private formatCairoDateLabel(isoDate?: string): string {
        const date = isoDate ? new Date(isoDate) : new Date();
        if (Number.isNaN(date.getTime())) {
            return new Date().toISOString().slice(0, 10);
        }
        return new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Africa/Cairo',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
        }).format(date);
    }
}