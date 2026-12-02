import { Controller } from '@nestjs/common';
import { GrpcMethod } from '@nestjs/microservices';
import { BookingsService } from './bookings.service';
import { CreateDraftBookingInput } from './use-cases/create-draft-booking.use-case';

@Controller()
export class BookingsController {
    constructor(private readonly bookingsService: BookingsService) { }

    @GrpcMethod('BookingService', 'CreateDraftBooking')
    createDraftBooking(data: CreateDraftBookingInput) {
        return this.bookingsService.createDraftBooking(data);
    }

    @GrpcMethod('BookingService', 'GetBooking')
    getBooking(data: { booking_id: string; traveller_id: string }) {
        return this.bookingsService.getBooking(data);
    }

    @GrpcMethod('BookingService', 'AcceptTerms')
    acceptTerms(data: {
        booking_id: string;
        traveller_id: string;
        terms_version?: string;
        ip_address?: string;
        user_agent?: string;
    }) {
        return this.bookingsService.acceptTerms(data);
    }

    @GrpcMethod('BookingService', 'AbandonBooking')
    abandonBooking(data: {
        booking_id: string;
        traveller_id: string;
        correlation_id?: string;
    }) {
        return this.bookingsService.abandonBooking(data);
    }

    @GrpcMethod('BookingService', 'ConfirmPayment')
    confirmPayment(data: {
        booking_id?: string;
        bookingId?: string;
        traveller_id?: string;
        travellerId?: string;
        saved_card_id?: string;
        savedCardId?: string;
        idempotency_key?: string;
        idempotencyKey?: string;
        language?: string;
        correlation_id?: string;
        correlationId?: string;
    }) {
        return this.bookingsService.confirmPayment({
            bookingId: data?.bookingId ?? data?.booking_id ?? '',
            travellerId: data?.travellerId ?? data?.traveller_id ?? '',
            savedCardId: data?.savedCardId ?? data?.saved_card_id ?? '',
            idempotencyKey: data?.idempotencyKey ?? data?.idempotency_key ?? '',
            language: data?.language,
            correlationId: data?.correlationId ?? data?.correlation_id,
        });
    }

    @GrpcMethod('BookingService', 'GetBookingTickets')
    getBookingTickets(data: { booking_id: string; traveller_id: string }) {
        return this.bookingsService.getBookingTickets(data);
    }

    @GrpcMethod('BookingService', 'GetTravellerTickets')
    getTravellerTickets(data: { traveller_id: string }) {
        return this.bookingsService.getTravellerTickets(data);
    }

    @GrpcMethod('BookingService', 'VerifyTicketQr')
    verifyTicketQr(data: {
        qr_payload_json?: string;
        qr_signature?: string;
        ticket_number?: string;
    }) {
        return this.bookingsService.verifyTicketQr(data);
    }

    @GrpcMethod('BookingService', 'PreviewTicketCancellation')
    previewTicketCancellation(data: {
        ticket_id?: string;
        ticketId?: string;
        traveller_id?: string;
        travellerId?: string;
        language?: string;
    }) {
        return this.bookingsService.previewTicketCancellation({
            ticketId: data?.ticketId ?? data?.ticket_id ?? '',
            travellerId: data?.travellerId ?? data?.traveller_id ?? '',
            language: data?.language,
        });
    }

    @GrpcMethod('BookingService', 'ConfirmTicketCancellation')
    confirmTicketCancellation(data: {
        ticket_id?: string;
        ticketId?: string;
        traveller_id?: string;
        travellerId?: string;
        accepted_outcome_token?: string;
        acceptedOutcomeToken?: string;
        idempotency_key?: string;
        idempotencyKey?: string;
        language?: string;
        correlation_id?: string;
        correlationId?: string;
    }) {
        return this.bookingsService.confirmTicketCancellation({
            ticketId: data?.ticketId ?? data?.ticket_id ?? '',
            travellerId: data?.travellerId ?? data?.traveller_id ?? '',
            acceptedOutcomeToken:
                data?.acceptedOutcomeToken ?? data?.accepted_outcome_token ?? '',
            idempotencyKey: data?.idempotencyKey ?? data?.idempotency_key ?? '',
            language: data?.language,
            correlationId: data?.correlationId ?? data?.correlation_id,
        });
    }
}