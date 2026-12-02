import { Controller, UseFilters } from '@nestjs/common';
import { GrpcMethod } from '@nestjs/microservices';
import { Metadata } from '@grpc/grpc-js';
import { SavedCardsService } from './services/saved-cards.service';
import { GlobalRpcExceptionFilter } from '../../common/filters/rpc-exception.filter';

@UseFilters(GlobalRpcExceptionFilter)
@Controller()
export class SavedCardsController {
    constructor(private readonly savedCardsService: SavedCardsService) { }

    private extractCorrelationId(metadata?: Metadata): string | undefined {
        return metadata?.get('x-correlation-id')?.[0]?.toString();
    }

    @GrpcMethod('PaymentService', 'ListSavedCards')
    async listSavedCards(data: any, metadata?: Metadata) {
        const res = await this.savedCardsService.listSavedCards({
            travellerId: data?.traveller_id ?? data?.travellerId ?? '',
            correlationId: this.extractCorrelationId(metadata),
        });

        return {
            cards: res.cards.map((c) => ({
                id: c.id,
                brand: c.brand,
                last4: c.last4,
                exp_month: c.expMonth,
                exp_year: c.expYear,
                holder_name: c.holderName,
                is_default: c.isDefault,
                is_expired: c.isExpired,
                can_pay: c.canPay,
            })),
        };
    }

    @GrpcMethod('PaymentService', 'StartCardSetup')
    async startCardSetup(data: any, metadata?: Metadata) {
        const res = await this.savedCardsService.startCardSetup({
            travellerId: data?.traveller_id ?? data?.travellerId ?? '',
            idempotencyKey: data?.idempotency_key ?? data?.idempotencyKey,
            correlationId: this.extractCorrelationId(metadata),
        });

        return {
            setup_intent_id: res.setupIntentId,
            client_secret: res.clientSecret,
        };
    }

    @GrpcMethod('PaymentService', 'ConfirmSavedCard')
    async confirmSavedCard(data: any, metadata?: Metadata) {
        const res = await this.savedCardsService.confirmSavedCard({
            setupIntentId:
                data?.setup_intent_id ??
                data?.setupIntentId ??
                data?.setup_intent ??
                data?.setupIntent ??
                '',
            travellerId: data?.traveller_id ?? data?.travellerId,
            correlationId: this.extractCorrelationId(metadata),
        });

        return {
            confirmed: res.confirmed,
            already_saved: res.alreadySaved,
            card: res.card
                ? {
                    id: res.card.id,
                    brand: res.card.brand,
                    last4: res.card.last4,
                    exp_month: res.card.expMonth,
                    exp_year: res.card.expYear,
                    holder_name: res.card.holderName,
                    is_default: res.card.isDefault,
                    is_expired: res.card.isExpired,
                    can_pay: res.card.canPay,
                }
                : null,
        };
    }

    @GrpcMethod('PaymentService', 'DeleteSavedCard')
    async deleteSavedCard(data: any, metadata?: Metadata) {
        const res = await this.savedCardsService.deleteSavedCard({
            travellerId: data?.traveller_id ?? data?.travellerId ?? '',
            cardId: data?.card_id ?? data?.cardId ?? '',
            correlationId: this.extractCorrelationId(metadata),
        });

        return {
            deleted: res.deleted,
        };
    }
}