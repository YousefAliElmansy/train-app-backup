import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ClientGrpc, RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { firstValueFrom, timeout } from 'rxjs';
import { INVENTORY_CLIENT, PAYMENT_CLIENT } from '../../../clients/booking-clients.module';
import { Booking, BookingStatus } from '../entities/booking.entity';

export interface ConfirmPaymentCommand {
    bookingId: string;
    travellerId: string;
    savedCardId: string;
    idempotencyKey?: string;
    language?: string;
    correlationId?: string;
}

@Injectable()
export class ConfirmPaymentUseCase implements OnModuleInit {
    private readonly logger = new Logger(ConfirmPaymentUseCase.name);
    private inventoryService: any;
    private paymentService: any;

    constructor(
        @InjectRepository(Booking)
        private readonly bookingRepo: Repository<Booking>,
        @Inject(INVENTORY_CLIENT) private readonly inventoryClient: ClientGrpc,
        @Inject(PAYMENT_CLIENT) private readonly paymentClient: ClientGrpc,
    ) { }

    onModuleInit() {
        this.inventoryService = this.inventoryClient.getService('InventoryService');
        this.paymentService = this.paymentClient.getService('PaymentService');
    }

    async execute(command: ConfirmPaymentCommand) {
        const booking = await this.bookingRepo.findOne({ where: { id: command.bookingId } });
        if (!booking || !command.travellerId || booking.travellerId !== command.travellerId) {
            throw new RpcException({
                code: GrpcStatus.NOT_FOUND,
                message: 'BOOKING_NOT_FOUND',
            });
        }

        const now = new Date();
        const isTerminalOrExpired =
            booking.status === BookingStatus.EXPIRED ||
            booking.status === BookingStatus.ABANDONED ||
            booking.status === BookingStatus.CANCELLED ||
            (booking.expiresAt ? new Date(booking.expiresAt) <= now : false);

        if (isTerminalOrExpired) {
            throw new RpcException({
                code: GrpcStatus.FAILED_PRECONDITION,
                message: 'BOOKING_HOLD_EXPIRED',
            });
        }

        const idempotencyKey = command.idempotencyKey?.trim() || `pay:${booking.id}`;

        const payRes: any = await firstValueFrom(
            this.paymentService
                .InitiatePayment({
                    booking_id: booking.id,
                    booking_reference: booking.bookingReference,
                    traveller_id: booking.travellerId,
                    idempotency_key: idempotencyKey,
                    amount_piasters: booking.totalPiasters ?? 0,
                    currency: booking.currency || 'EGP',
                    expires_at: booking.expiresAt ? new Date(booking.expiresAt).toISOString() : '',
                    correlation_id: command.correlationId ?? booking.id,
                    saved_card_id: command.savedCardId,
                })
                .pipe(timeout(5000)),
        );

        const paymentStatus = String(payRes?.status ?? 'PENDING');
        const requiresAction = Boolean(payRes?.requires_action);

        let holdExtended = false;
        let nextExpiresAt: Date | null = booking.expiresAt ? new Date(booking.expiresAt) : null;

        if (requiresAction && booking.holdId && typeof this.inventoryService?.ExtendHold === 'function') {
            try {
                const extendRes: any = await firstValueFrom(
                    this.inventoryService
                        .ExtendHold({
                            hold_id: booking.holdId,
                            traveller_id: booking.travellerId,
                            booking_id: booking.id,
                            extra_seconds: 300,
                            reason: '3DS_AUTHENTICATION',
                        })
                        .pipe(timeout(4000)),
                );
                if (extendRes?.extended !== false) {
                    holdExtended = true;
                    nextExpiresAt = extendRes?.expires_at
                        ? new Date(extendRes.expires_at)
                        : new Date(Date.now() + 5 * 60 * 1000);
                }
            } catch (err) {
                this.logger.warn(
                    `Failed extending hold [${booking.holdId}] during 3DS for booking [${booking.id}]: ${(err as Error).message}`,
                );
            }
        }

        booking.status = BookingStatus.AWAITING_PAYMENT;
        booking.paymentId = payRes?.payment_id || booking.paymentId;
        booking.providerIntentId = payRes?.provider_intent_id || booking.providerIntentId;
        booking.checkoutUrl = payRes?.checkout_url || booking.checkoutUrl;
        if (nextExpiresAt) {
            booking.expiresAt = nextExpiresAt;
        }

        const savedBooking = await this.bookingRepo.save(booking);

        const responseBookingStatus =
            paymentStatus === 'CAPTURED' ? BookingStatus.CONFIRMED : savedBooking.status;

        return {
            booking_id: savedBooking.id,
            booking_reference: savedBooking.bookingReference ?? '',
            booking_status: responseBookingStatus,
            payment_id: payRes?.payment_id ?? savedBooking.paymentId ?? '',
            provider_intent_id: payRes?.provider_intent_id ?? savedBooking.providerIntentId ?? '',
            payment_status: paymentStatus,
            client_secret: payRes?.client_secret ?? '',
            requires_action: requiresAction,
            hold_extended: holdExtended,
            expires_at: savedBooking.expiresAt ? new Date(savedBooking.expiresAt).toISOString() : '',
        };
    }
}