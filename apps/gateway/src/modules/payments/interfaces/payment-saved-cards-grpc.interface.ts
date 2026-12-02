import { Observable } from 'rxjs';
import { Metadata } from '@grpc/grpc-js';

export interface PaymentSavedCardsGrpcService {
    listSavedCards(
        data: { traveller_id: string },
        metadata?: Metadata,
    ): Observable<{
        cards: Array<{
            id: string;
            brand: string;
            last4: string;
            exp_month: number;
            exp_year: number;
            holder_name: string;
            is_default: boolean;
            is_expired: boolean;
            can_pay: boolean;
        }>;
    }>;

    startCardSetup(
        data: { traveller_id: string; idempotency_key?: string },
        metadata?: Metadata,
    ): Observable<{
        setup_intent_id: string;
        client_secret: string | null;
    }>;

    confirmSavedCard(
        data: { setup_intent_id: string; traveller_id?: string },
        metadata?: Metadata,
    ): Observable<{
        confirmed: boolean;
        already_saved: boolean;
        card: {
            id: string;
            brand: string;
            last4: string;
            exp_month: number;
            exp_year: number;
            holder_name: string;
            is_default: boolean;
            is_expired: boolean;
            can_pay: boolean;
        } | null;
    }>;

    deleteSavedCard(
        data: { traveller_id: string; card_id: string },
        metadata?: Metadata,
    ): Observable<{
        deleted: boolean;
    }>;
}