import { Metadata } from '@grpc/grpc-js';
import { Observable } from 'rxjs';

export interface BookingGrpcService {
    createDraftBooking(
        data: {
            traveller_id: string;
            idempotency_key: string;
            saved_passenger_ids: string[];
            legs: Array<{
                trip_id: string;
                origin_station_id: string;
                destination_station_id: string;
                class_code: string;
            }>;
            language: string;
            correlation_id: string;
        },
        metadata?: Metadata,
    ): Observable<any>;

    getBooking(
        data: {
            booking_id: string;
            traveller_id: string;
            language: string;
            correlation_id: string;
        },
        metadata?: Metadata,
    ): Observable<any>;

    acceptTerms(
        data: {
            booking_id: string;
            traveller_id: string;
            terms_version: string;
            ip_address: string;
            user_agent: string;
            correlation_id: string;
        },
        metadata?: Metadata,
    ): Observable<any>;

    abandonBooking(
        data: {
            booking_id: string;
            traveller_id: string;
            correlation_id: string;
        },
        metadata?: Metadata,
    ): Observable<any>;

    confirmPayment(
        data: {
            booking_id: string;
            traveller_id: string;
            saved_card_id: string;
            idempotency_key: string;
            language?: string;
            correlation_id?: string;
        },
        metadata?: Metadata,
    ): Observable<any>;

    getBookingTickets(
        data: {
            booking_id: string;
            traveller_id: string;
            correlation_id?: string;
        },
        metadata?: Metadata,
    ): Observable<any>;

    getTravellerTickets(
        data: {
            traveller_id: string;
            correlation_id?: string;
        },
        metadata?: Metadata,
    ): Observable<any>;

    verifyTicketQr(
        data: {
            qr_payload_json?: string;
            qr_signature?: string;
            ticket_number?: string;
            correlation_id?: string;
        },
        metadata?: Metadata,
    ): Observable<any>;

    previewTicketCancellation(
        data: {
            ticket_id: string;
            traveller_id: string;
            language?: string;
            correlation_id?: string;
        },
        metadata?: Metadata,
    ): Observable<any>;

    confirmTicketCancellation(
        data: {
            ticket_id: string;
            traveller_id: string;
            accepted_outcome_token: string;
            idempotency_key: string;
            language?: string;
            correlation_id?: string;
        },
        metadata?: Metadata,
    ): Observable<any>;
}