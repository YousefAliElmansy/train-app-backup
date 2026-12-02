import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { ClientGrpc } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource } from 'typeorm';
import { firstValueFrom, timeout } from 'rxjs';
import { INVENTORY_CLIENT, PAYMENT_CLIENT } from '../../../clients/booking-clients.module';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { BookingSagaStep, SagaStepStatus } from '../entities/booking-saga-step.entity';
import { BookingCompensationHelper } from './booking-compensation.helper';
import { LatePaymentCaptureHelper } from './late-payment-capture.helper';

export { mapTicketsForEventPayload } from './booking-outbox.helper';

@Injectable()
export class BookingSagaOrchestratorHelper implements OnModuleInit {
    private inventoryService: any;
    private paymentService: any;

    constructor(
        private readonly dataSource: DataSource,
        @Inject(INVENTORY_CLIENT) private readonly inventoryClient: ClientGrpc,
        @Inject(PAYMENT_CLIENT) private readonly paymentClient: ClientGrpc,
        private readonly compensationHelper: BookingCompensationHelper,
        private readonly latePaymentCaptureHelper: LatePaymentCaptureHelper,
    ) { }

    onModuleInit() {
        this.inventoryService = this.inventoryClient.getService('InventoryService');
        this.paymentService = this.paymentClient.getService('PaymentService');
    }

    isNonRetriableError(err: any): boolean {
        const code = err?.code;
        if (
            code === GrpcStatus.FAILED_PRECONDITION ||
            code === GrpcStatus.INVALID_ARGUMENT ||
            code === GrpcStatus.NOT_FOUND ||
            code === GrpcStatus.PERMISSION_DENIED
        ) {
            return true;
        }
        const msg = String(err?.details || err?.message || '');
        return (
            msg.includes('SALES_CLOSED') ||
            msg.includes('TRIP_CANCELLED') ||
            msg.includes('INVALID_ARGUMENT')
        );
    }

    private async markStepFailed(bookingId: string, stepName: string, err: unknown): Promise<void> {
        await this.dataSource.getRepository(BookingSagaStep).update(
            { bookingId, stepName },
            {
                status: SagaStepStatus.FAILED,
                attempts: () => 'attempts + 1',
                lastError: (err as Error).message,
            },
        );
    }

    async executeHoldSeatsStep(params: {
        bookingId: string;
        travellerId: string;
        legs: Array<{
            trip_id: string;
            origin_station_id: string;
            destination_station_id: string;
            class_code: string;
        }>;
        passengers: Array<{ national_id: string; passenger_id: string }>;
    }): Promise<any> {
        try {
            return await firstValueFrom(
                this.inventoryService
                    .CreateHold({
                        traveller_id: params.travellerId,
                        idempotency_key: `hold:${params.bookingId}`,
                        legs: params.legs,
                        passengers: params.passengers,
                    })
                    .pipe(timeout(4000)),
            );
        } catch (err) {
            await this.markStepFailed(params.bookingId, 'HOLD_SEATS', err);
            throw err;
        }
    }

    async confirmHold(booking: Booking): Promise<{ confirmed: boolean; status: string }> {
        if (!booking.holdId) {
            return { confirmed: true, status: 'confirmed' };
        }

        const res: any = await firstValueFrom(
            this.inventoryService
                .ConfirmHold({
                    hold_id: booking.holdId,
                    traveller_id: booking.travellerId,
                    booking_id: booking.id,
                })
                .pipe(timeout(4000)),
        );

        return {
            confirmed: Boolean(res?.confirmed),
            status: String(res?.status ?? 'confirmed'),
        };
    }

    async executeInitiatePaymentStep(booking: Booking): Promise<any> {
        try {
            const payRes: any = await firstValueFrom(
                this.paymentService
                    .InitiatePayment({
                        booking_id: booking.id,
                        booking_reference: booking.bookingReference,
                        traveller_id: booking.travellerId,
                        idempotency_key: `pay:${booking.id}`,
                        amount_piasters: booking.totalPiasters ?? 0,
                        currency: booking.currency || 'EGP',
                        expires_at: booking.expiresAt ? booking.expiresAt.toISOString() : '',
                        correlation_id: booking.id,
                    })
                    .pipe(timeout(4000)),
            );

            await this.dataSource.transaction(async (em) => {
                await em.update(
                    Booking,
                    { id: booking.id },
                    {
                        status: BookingStatus.AWAITING_PAYMENT,
                        paymentId: payRes.payment_id ?? null,
                        providerIntentId: payRes.provider_intent_id ?? null,
                        checkoutUrl: payRes.checkout_url ?? null,
                    },
                );
                await em.update(
                    BookingSagaStep,
                    { bookingId: booking.id, stepName: 'INITIATE_PAYMENT' },
                    {
                        status: SagaStepStatus.COMPLETED,
                        attempts: () => 'attempts + 1',
                        lastError: null,
                    },
                );
            });

            return payRes;
        } catch (err) {
            await this.markStepFailed(booking.id, 'INITIATE_PAYMENT', err);
            throw err;
        }
    }

    async handleLatePaymentCapture(booking: Booking): Promise<void> {
        return this.latePaymentCaptureHelper.handleLatePaymentCapture(booking);
    }

    async compensateAndCancel(
        booking: Booking,
        reason: string,
        targetStatus: BookingStatus.CANCELLED | BookingStatus.ABANDONED | BookingStatus.EXPIRED = BookingStatus.CANCELLED,
    ): Promise<{ seatsReleased: boolean; lateCaptureDetected: boolean }> {
        return this.compensationHelper.compensateAndCancel(booking, reason, targetStatus);
    }
}