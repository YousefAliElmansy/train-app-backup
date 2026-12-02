import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ClientGrpc } from '@nestjs/microservices';
import { DataSource } from 'typeorm';
import { firstValueFrom, timeout } from 'rxjs';
import { INVENTORY_CLIENT, PAYMENT_CLIENT } from '../../../clients/booking-clients.module';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { BookingOutboxHelper } from './booking-outbox.helper';

@Injectable()
export class BookingCompensationHelper implements OnModuleInit {
    private readonly logger = new Logger(BookingCompensationHelper.name);
    private inventoryService: any;
    private paymentService: any;

    constructor(
        private readonly dataSource: DataSource,
        @Inject(INVENTORY_CLIENT) private readonly inventoryClient: ClientGrpc,
        @Inject(PAYMENT_CLIENT) private readonly paymentClient: ClientGrpc,
        private readonly outboxHelper: BookingOutboxHelper,
    ) { }

    onModuleInit() {
        this.inventoryService = this.inventoryClient.getService('InventoryService');
        this.paymentService = this.paymentClient.getService('PaymentService');
    }

    async compensateAndCancel(
        booking: Booking,
        reason: string,
        targetStatus: BookingStatus.CANCELLED | BookingStatus.ABANDONED | BookingStatus.EXPIRED = BookingStatus.CANCELLED,
    ): Promise<{ seatsReleased: boolean; lateCaptureDetected: boolean }> {
        let seatsReleased = true;
        let lateCaptureDetected = false;
        let capturedAtStr = '';

        if (booking.holdId) {
            try {
                const rel: any = await firstValueFrom(
                    this.inventoryService
                        .ReleaseHold({
                            hold_id: booking.holdId,
                            traveller_id: booking.travellerId,
                            reason,
                        })
                        .pipe(timeout(3000)),
                );
                seatsReleased = Boolean(rel?.released ?? true);
            } catch (err) {
                seatsReleased = false;
                this.logger.warn(
                    `[SagaCompensate] ReleaseHold failed for booking ${booking.id}: ${(err as Error).message}`,
                );
            }
        }

        if (booking.paymentId) {
            try {
                const cancelRes: any = await firstValueFrom(
                    this.paymentService
                        .CancelPayment({
                            booking_id: booking.id,
                            payment_id: booking.paymentId,
                            idempotency_key: `cancel:${booking.id}`,
                            reason,
                        })
                        .pipe(timeout(3000)),
                );

                if (cancelRes?.already_captured || cancelRes?.status === 'ALREADY_CAPTURED') {
                    lateCaptureDetected = true;
                    capturedAtStr = cancelRes.captured_at || new Date().toISOString();
                }
            } catch (err) {
                this.logger.warn(
                    `[SagaCompensate] CancelPayment failed for booking ${booking.id}: ${(err as Error).message}`,
                );
            }
        }

        await this.dataSource.transaction(async (em) => {
            if (lateCaptureDetected) {
                const detectedAt = capturedAtStr ? new Date(capturedAtStr) : new Date();
                await em.update(
                    Booking,
                    { id: booking.id },
                    {
                        status: BookingStatus.LATE_PAYMENT_REVIEW,
                        latePaymentDetectedAt: detectedAt,
                    },
                );

                await this.outboxHelper.enqueueEvent(em, {
                    eventType: 'booking.late_payment.review',
                    aggregateId: booking.id,
                    payload: {
                        bookingId: booking.id,
                        bookingReference: booking.bookingReference,
                        travellerId: booking.travellerId,
                        paymentId: booking.paymentId,
                        amountPiasters: booking.totalPiasters,
                        currency: booking.currency,
                        detectedAt: detectedAt.toISOString(),
                        rule: 'BR-36',
                    },
                });
                return;
            }

            await em.update(
                Booking,
                { id: booking.id },
                {
                    status: targetStatus,
                    ...(targetStatus === BookingStatus.ABANDONED ? { abandonedAt: new Date() } : {}),
                },
            );

            const eventType =
                targetStatus === BookingStatus.ABANDONED
                    ? 'booking.abandoned'
                    : targetStatus === BookingStatus.EXPIRED
                        ? 'booking.expired'
                        : 'booking.cancelled';

            await this.outboxHelper.enqueueEvent(em, {
                eventType,
                aggregateId: booking.id,
                payload: {
                    bookingId: booking.id,
                    bookingReference: booking.bookingReference,
                    travellerId: booking.travellerId,
                    holdId: booking.holdId,
                    paymentId: booking.paymentId,
                    reason,
                },
            });
        });

        return { seatsReleased, lateCaptureDetected };
    }
}