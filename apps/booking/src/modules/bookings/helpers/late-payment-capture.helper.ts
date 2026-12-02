import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ClientGrpc } from '@nestjs/microservices';
import { DataSource } from 'typeorm';
import { firstValueFrom, timeout } from 'rxjs';
import { INVENTORY_CLIENT, PAYMENT_CLIENT } from '../../../clients/booking-clients.module';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { TicketIssuanceHelper } from './ticket-issuance.helper';
import { BookingOutboxHelper, mapTicketsForEventPayload } from './booking-outbox.helper';

@Injectable()
export class LatePaymentCaptureHelper implements OnModuleInit {
    private readonly logger = new Logger(LatePaymentCaptureHelper.name);
    private inventoryService: any;
    private paymentService: any;

    constructor(
        private readonly dataSource: DataSource,
        @Inject(INVENTORY_CLIENT) private readonly inventoryClient: ClientGrpc,
        @Inject(PAYMENT_CLIENT) private readonly paymentClient: ClientGrpc,
        private readonly ticketIssuance: TicketIssuanceHelper,
        private readonly outboxHelper: BookingOutboxHelper,
    ) { }

    onModuleInit() {
        this.inventoryService = this.inventoryClient.getService('InventoryService');
        this.paymentService = this.paymentClient.getService('PaymentService');
    }

    async handleLatePaymentCapture(booking: Booking): Promise<void> {
        this.logger.warn(
            `[BR-36] Handling late payment capture for booking [${booking.id}] (payment=${booking.paymentId})`,
        );

        let seatsSecured = false;
        let seatsChanged = false;

        if (booking.holdId && typeof this.inventoryService?.ReallocateHold === 'function') {
            try {
                const realloc: any = await firstValueFrom(
                    this.inventoryService
                        .ReallocateHold({
                            hold_id: booking.holdId,
                            booking_id: booking.id,
                            traveller_id: booking.travellerId,
                        })
                        .pipe(timeout(4000)),
                );
                seatsSecured = Boolean(realloc?.allocated ?? realloc?.confirmed);
                seatsChanged = Boolean(realloc?.seats_changed ?? realloc?.seatsChanged ?? false);
            } catch (err) {
                this.logger.warn(
                    `[BR-36] ReallocateHold failed for booking [${booking.id}]: ${(err as Error).message}`,
                );
            }
        }

        if (seatsSecured) {
            let issuedTicketsCount = 0;

            await this.dataSource.transaction(async (em) => {
                await em.update(
                    Booking,
                    { id: booking.id },
                    {
                        status: BookingStatus.CONFIRMED,
                        latePaymentDetectedAt: booking.latePaymentDetectedAt ?? new Date(),
                    },
                );

                const tickets = await this.ticketIssuance.issueTicketsForBookingInTx(em, booking.id);
                issuedTicketsCount = tickets.length;

                const eventType = seatsChanged
                    ? 'booking.seats_changed_after_late_payment'
                    : 'booking.confirmed';

                await this.outboxHelper.enqueueEvent(em, {
                    eventType,
                    aggregateId: booking.id,
                    payload: {
                        bookingId: booking.id,
                        bookingReference: booking.bookingReference,
                        travellerId: booking.travellerId,
                        holdId: booking.holdId,
                        paymentId: booking.paymentId,
                        amountPiasters: booking.totalPiasters,
                        currency: booking.currency,
                        seatsChanged,
                        ticketCount: issuedTicketsCount,
                        tickets: mapTicketsForEventPayload(tickets),
                        rule: 'BR-36',
                    },
                });
            });

            this.logger.log(
                `[BR-36] Booking [${booking.id}] confirmed after late payment with ${issuedTicketsCount} ticket(s) (seatsChanged=${seatsChanged})`,
            );
            return;
        }

        const fullRefundPiasters = booking.totalPiasters ?? 0;

        if (booking.paymentId && typeof this.paymentService?.RefundPayment === 'function') {
            try {
                await firstValueFrom(
                    this.paymentService
                        .RefundPayment({
                            booking_id: booking.id,
                            payment_id: booking.paymentId,
                            amount_piasters: fullRefundPiasters,
                            reason: 'BR_36_LATE_PAYMENT_NO_SEATS',
                            idempotency_key: `refund-late:${booking.id}`,
                        })
                        .pipe(timeout(4000)),
                );
            } catch (err) {
                this.logger.warn(
                    `[BR-36] RefundPayment RPC failed for [${booking.id}], falling back to outbox: ${(err as Error).message}`,
                );
            }
        }

        await this.dataSource.transaction(async (em) => {
            await em.update(
                Booking,
                { id: booking.id },
                {
                    status: BookingStatus.LATE_PAYMENT_REVIEW,
                    latePaymentDetectedAt: booking.latePaymentDetectedAt ?? new Date(),
                },
            );

            await this.outboxHelper.enqueueEvent(em, {
                eventType: 'booking.late_payment.refund_requested',
                aggregateId: booking.id,
                payload: {
                    bookingId: booking.id,
                    bookingReference: booking.bookingReference,
                    travellerId: booking.travellerId,
                    paymentId: booking.paymentId,
                    refundAmountPiasters: fullRefundPiasters,
                    includesBookingFee: true,
                    currency: booking.currency,
                    rule: 'BR-36',
                },
            });
        });

        this.logger.warn(
            `[BR-36] Full refund (${fullRefundPiasters} piasters) requested for late payment on booking [${booking.id}]`,
        );
    }
}