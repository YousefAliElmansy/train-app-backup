import { Injectable } from '@nestjs/common';
import {
    CreateDraftBookingInput,
    CreateDraftBookingUseCase,
} from './use-cases/create-draft-booking.use-case';
import { GetBookingUseCase } from './use-cases/get-booking.use-case';
import { AcceptTermsUseCase } from './use-cases/accept-terms.use-case';
import { AbandonBookingUseCase } from './use-cases/abandon-booking.use-case';
import {
    ConfirmPaymentCommand,
    ConfirmPaymentUseCase,
} from './use-cases/confirm-payment.use-case';
import { GetBookingTicketsUseCase } from './use-cases/get-booking-tickets.use-case';
import { GetTravellerTicketsUseCase } from './use-cases/get-traveller-tickets.use-case';
import { VerifyTicketQrUseCase } from './use-cases/verify-ticket-qr.use-case';
import { PreviewTicketCancellationUseCase } from './use-cases/preview-ticket-cancellation.use-case';
import { ConfirmTicketCancellationUseCase } from './use-cases/confirm-ticket-cancellation.use-case';

@Injectable()
export class BookingsService {
    constructor(
        private readonly createDraftBookingUseCase: CreateDraftBookingUseCase,
        private readonly getBookingUseCase: GetBookingUseCase,
        private readonly acceptTermsUseCase: AcceptTermsUseCase,
        private readonly abandonBookingUseCase: AbandonBookingUseCase,
        private readonly confirmPaymentUseCase: ConfirmPaymentUseCase,
        private readonly getBookingTicketsUseCase: GetBookingTicketsUseCase,
        private readonly getTravellerTicketsUseCase: GetTravellerTicketsUseCase,
        private readonly verifyTicketQrUseCase: VerifyTicketQrUseCase,
        private readonly previewTicketCancellationUseCase: PreviewTicketCancellationUseCase,
        private readonly confirmTicketCancellationUseCase: ConfirmTicketCancellationUseCase,
    ) { }

    createDraftBooking(input: CreateDraftBookingInput) {
        return this.createDraftBookingUseCase.execute(input);
    }

    getBooking(input: { booking_id: string; traveller_id: string }) {
        return this.getBookingUseCase.execute(input);
    }

    acceptTerms(input: {
        booking_id: string;
        traveller_id: string;
        terms_version?: string;
        ip_address?: string;
        user_agent?: string;
    }) {
        return this.acceptTermsUseCase.execute(input);
    }

    abandonBooking(input: {
        booking_id: string;
        traveller_id: string;
        correlation_id?: string;
    }) {
        return this.abandonBookingUseCase.execute(input);
    }

    confirmPayment(input: ConfirmPaymentCommand) {
        return this.confirmPaymentUseCase.execute(input);
    }

    getBookingTickets(input: { booking_id: string; traveller_id: string }) {
        return this.getBookingTicketsUseCase.execute(input);
    }

    getTravellerTickets(input: { traveller_id: string }) {
        return this.getTravellerTicketsUseCase.execute(input);
    }

    verifyTicketQr(input: {
        qr_payload_json?: string;
        qr_signature?: string;
        ticket_number?: string;
    }) {
        return this.verifyTicketQrUseCase.execute(input);
    }

    async previewTicketCancellation(input: {
        ticketId: string;
        travellerId: string;
        language?: string;
        now?: Date;
    }) {
        const res = await this.previewTicketCancellationUseCase.execute(input);

        return {
            preview: {
                can_cancel: res.canCancel,
                outcome_code: res.outcomeCode,
                refund_percent: res.refundPercent,
                ticket_fare_piasters: res.ticketFarePiasters,
                refund_amount_piasters: res.refundAmountPiasters,
                booking_fee_piasters: res.bookingFeePiasters,
                boarding_at: res.boardingAt,
                outcome_token: res.outcomeToken,
                refusal_code: res.refusalCode,
                message: res.message,
                next_step_hint: res.nextStepHint,
            },
        };
    }

    async confirmTicketCancellation(input: {
        ticketId: string;
        travellerId: string;
        acceptedOutcomeToken: string;
        idempotencyKey: string;
        language?: string;
        correlationId?: string;
        now?: Date;
    }) {
        const res = await this.confirmTicketCancellationUseCase.execute(input);

        return {
            cancelled: res.cancelled,
            already_cancelled: res.alreadyCancelled,
            outcome_changed: res.outcomeChanged,
            ticket_id: res.ticketId,
            ticket_status: res.ticketStatus,
            refund_status: res.refundStatus,
            refund_date_label: res.refundDateLabel,
            refund_amount_piasters: res.refundAmountPiasters,
            current_preview: res.currentPreview
                ? {
                    can_cancel: res.currentPreview.canCancel,
                    outcome_code: res.currentPreview.outcomeCode,
                    refund_percent: res.currentPreview.refundPercent,
                    ticket_fare_piasters: res.currentPreview.ticketFarePiasters,
                    refund_amount_piasters: res.currentPreview.refundAmountPiasters,
                    booking_fee_piasters: res.currentPreview.bookingFeePiasters,
                    boarding_at: res.currentPreview.boardingAt,
                    outcome_token: res.currentPreview.outcomeToken,
                    refusal_code: res.currentPreview.refusalCode,
                    message: res.currentPreview.message,
                    next_step_hint: res.currentPreview.nextStepHint,
                }
                : undefined,
        };
    }
}