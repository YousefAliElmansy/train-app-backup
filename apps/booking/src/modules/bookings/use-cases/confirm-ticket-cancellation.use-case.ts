import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource, Repository } from 'typeorm';
import { ErrorCode } from '@app/common';
import { Booking, BookingStatus } from '../entities/booking.entity';
import {
    Ticket,
    TicketRefundStatus,
    TicketStatus,
} from '../entities/ticket.entity';
import { BookingOutboxHelper } from '../helpers/booking-outbox.helper';
import {
    CancellationPreviewResult,
    PreviewTicketCancellationUseCase,
} from './preview-ticket-cancellation.use-case';

export interface ConfirmTicketCancellationResult {
    cancelled: boolean;
    alreadyCancelled: boolean;
    outcomeChanged: boolean;
    ticketId: string;
    ticketStatus: string;
    refundStatus: string;
    refundDateLabel: string;
    refundAmountPiasters: number;
    currentPreview?: CancellationPreviewResult;
}

@Injectable()
export class ConfirmTicketCancellationUseCase {
    private readonly logger = new Logger(ConfirmTicketCancellationUseCase.name);

    constructor(
        @InjectDataSource()
        private readonly dataSource: DataSource,
        @InjectRepository(Ticket)
        private readonly ticketRepo: Repository<Ticket>,
        @InjectRepository(Booking)
        private readonly bookingRepo: Repository<Booking>,
        private readonly previewUseCase: PreviewTicketCancellationUseCase,
        private readonly outboxHelper: BookingOutboxHelper,
    ) { }

    private fail(code: ErrorCode, grpc: GrpcStatus, message: string): never {
        throw new RpcException({ code: grpc, message: JSON.stringify({ code, message }) });
    }

    async execute(params: {
        ticketId: string;
        travellerId: string;
        acceptedOutcomeToken: string;
        idempotencyKey: string;
        language?: string;
        correlationId?: string;
        now?: Date;
    }): Promise<ConfirmTicketCancellationResult> {
        const now = params.now ?? new Date();

        if (!params.ticketId || !params.travellerId || !params.idempotencyKey?.trim()) {
            this.fail(
                ErrorCode.VALIDATION_FAILED,
                GrpcStatus.INVALID_ARGUMENT,
                'Missing ticketId, travellerId, or idempotencyKey.',
            );
        }

        const idempotencyKey = params.idempotencyKey.trim();

        const existingIdem = await this.dataSource.query<
            Array<{ response_payload: ConfirmTicketCancellationResult }>
        >(
            `SELECT response_payload FROM cancellation_idempotency_keys WHERE idempotency_key = $1 LIMIT 1`,
            [idempotencyKey],
        );

        if (existingIdem.length > 0 && existingIdem[0].response_payload) {
            return existingIdem[0].response_payload;
        }

        const ticket = await this.ticketRepo.findOne({
            where: { id: params.ticketId, travellerId: params.travellerId },
        });

        if (!ticket) {
            this.fail(ErrorCode.TICKET_NOT_FOUND, GrpcStatus.NOT_FOUND, 'Ticket not found.');
        }

        const currentPreview = await this.previewUseCase.execute({
            ticketId: params.ticketId,
            travellerId: params.travellerId,
            language: params.language,
            now,
        });

        if (ticket.status === TicketStatus.CANCELLED) {
            const alreadyResult: ConfirmTicketCancellationResult = {
                cancelled: false,
                alreadyCancelled: true,
                outcomeChanged: false,
                ticketId: ticket.id,
                ticketStatus: TicketStatus.CANCELLED,
                refundStatus:
                    ticket.refundStatus === TicketRefundStatus.REFUNDED
                        ? 'Refunded'
                        : 'In Progress',
                refundDateLabel:
                    ticket.refundStatus === TicketRefundStatus.REFUNDED
                        ? ticket.refundDateCairo ?? 'Refunded'
                        : 'Pending',
                refundAmountPiasters: ticket.refundAmountPiasters ?? 0,
            };

            await this.persistIdempotency(idempotencyKey, params.travellerId, ticket.id, alreadyResult);
            return alreadyResult;
        }

        if (ticket.status !== TicketStatus.ISSUED) {
            this.fail(
                ticket.status === TicketStatus.USED
                    ? ErrorCode.TICKET_ALREADY_USED
                    : ErrorCode.TICKET_INVALID,
                GrpcStatus.FAILED_PRECONDITION,
                currentPreview.message,
            );
        }

        if (!currentPreview.canCancel) {
            this.fail(
                currentPreview.refusalCode === ErrorCode.TRIP_DEPARTED
                    ? ErrorCode.TRIP_DEPARTED
                    : ErrorCode.CANCELLATION_WINDOW_CLOSED,
                GrpcStatus.FAILED_PRECONDITION,
                currentPreview.message,
            );
        }

        if (currentPreview.outcomeToken !== params.acceptedOutcomeToken) {
            this.fail(
                ErrorCode.CANCELLATION_OUTCOME_CHANGED,
                GrpcStatus.FAILED_PRECONDITION,
                JSON.stringify({
                    outcomeChanged: true,
                    currentPreview,
                }),
            );
        }

        const refundAmountPiasters = currentPreview.refundAmountPiasters;
        const nextRefundStatus =
            refundAmountPiasters > 0
                ? TicketRefundStatus.PENDING
                : TicketRefundStatus.NONE;
        const refundDateLabel = refundAmountPiasters > 0 ? 'Pending' : 'N/A';

        return this.dataSource.transaction(async (em) => {
            const updateRes = await em
                .createQueryBuilder()
                .update(Ticket)
                .set({
                    status: TicketStatus.CANCELLED,
                    cancelledAt: now,
                    refundStatus: nextRefundStatus,
                    refundAmountPiasters,
                    refundDateCairo: refundAmountPiasters > 0 ? 'Pending' : null,
                    refundDelayCode: null,
                })
                .where('id = :ticketId', { ticketId: ticket.id })
                .andWhere('status = :expectedStatus', {
                    expectedStatus: TicketStatus.ISSUED,
                })
                .execute();

            if ((updateRes.affected ?? 0) === 0) {
                const latestTicket = await em.findOne(Ticket, { where: { id: ticket.id } });
                const concurrentResult: ConfirmTicketCancellationResult = {
                    cancelled: false,
                    alreadyCancelled: true,
                    outcomeChanged: false,
                    ticketId: ticket.id,
                    ticketStatus: TicketStatus.CANCELLED,
                    refundStatus:
                        latestTicket?.refundStatus === TicketRefundStatus.REFUNDED
                            ? 'Refunded'
                            : 'In Progress',
                    refundDateLabel:
                        latestTicket?.refundStatus === TicketRefundStatus.REFUNDED
                            ? latestTicket.refundDateCairo ?? 'Refunded'
                            : 'Pending',
                    refundAmountPiasters: latestTicket?.refundAmountPiasters ?? 0,
                };

                await this.persistIdempotencyInTx(
                    em,
                    idempotencyKey,
                    params.travellerId,
                    ticket.id,
                    concurrentResult,
                );
                return concurrentResult;
            }

            const booking = await em.findOne(Booking, { where: { id: ticket.bookingId } });
            const allBookingTickets = await em.find(Ticket, {
                where: { bookingId: ticket.bookingId },
            });
            const allCancelled =
                allBookingTickets.length > 0 &&
                allBookingTickets.every((t) => t.status === TicketStatus.CANCELLED);

            if (booking && allCancelled && booking.status !== BookingStatus.CANCELLED) {
                await em.update(
                    Booking,
                    { id: booking.id },
                    {
                        status: BookingStatus.CANCELLED,
                        cancelledAt: now,
                    },
                );
            }

            await this.outboxHelper.enqueueEvent(em, {
                eventType: 'ticket.cancelled',
                aggregateId: booking?.id ?? ticket.bookingId,
                correlationId: params.correlationId ?? ticket.id,
                payload: {
                    ticketId: ticket.id,
                    ticketNumber: ticket.ticketNumber,
                    bookingId: ticket.bookingId,
                    bookingReference: ticket.bookingReference,
                    travellerId: ticket.travellerId,
                    paymentId: booking?.paymentId ?? null,
                    providerIntentId: booking?.providerIntentId ?? null,
                    currency: booking?.currency ?? 'EGP',
                    farePiasters: ticket.farePiasters,
                    feeSharePiasters: ticket.feeSharePiasters ?? 0,
                    refundPercent: currentPreview.refundPercent,
                    refundAmountPiasters,
                    outcomeCode: currentPreview.outcomeCode,
                    cancelledAt: now.toISOString(),
                    bookingLegId: ticket.bookingLegId,
                    tripId: ticket.tripId,
                    originStationId: ticket.originStationId,
                    destinationStationId: ticket.destinationStationId,
                    coachNumber: ticket.coachNumber,
                    seatNumber: ticket.seatNumber,
                },
            });

            const confirmedResult: ConfirmTicketCancellationResult = {
                cancelled: true,
                alreadyCancelled: false,
                outcomeChanged: false,
                ticketId: ticket.id,
                ticketStatus: TicketStatus.CANCELLED,
                refundStatus: refundAmountPiasters > 0 ? 'In Progress' : 'None',
                refundDateLabel,
                refundAmountPiasters,
            };

            await this.persistIdempotencyInTx(
                em,
                idempotencyKey,
                params.travellerId,
                ticket.id,
                confirmedResult,
            );

            return confirmedResult;
        });
    }

    private async persistIdempotency(
        idempotencyKey: string,
        travellerId: string,
        ticketId: string,
        payload: ConfirmTicketCancellationResult,
    ): Promise<void> {
        await this.dataSource.query(
            `INSERT INTO cancellation_idempotency_keys (idempotency_key, traveller_id, ticket_id, response_payload)
       VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (idempotency_key) DO NOTHING`,
            [idempotencyKey, travellerId, ticketId, JSON.stringify(payload)],
        );
    }

    private async persistIdempotencyInTx(
        em: DataSource['manager'],
        idempotencyKey: string,
        travellerId: string,
        ticketId: string,
        payload: ConfirmTicketCancellationResult,
    ): Promise<void> {
        await em.query(
            `INSERT INTO cancellation_idempotency_keys (idempotency_key, traveller_id, ticket_id, response_payload)
       VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (idempotency_key) DO NOTHING`,
            [idempotencyKey, travellerId, ticketId, JSON.stringify(payload)],
        );
    }
}