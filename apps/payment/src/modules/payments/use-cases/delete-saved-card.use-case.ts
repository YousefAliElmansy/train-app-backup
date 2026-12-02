import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ErrorCode, FieldErrorCode } from '@app/common';
import { SavedCard } from '../entities/saved-card.entity';
import { StripeCardsAdapter } from '../helpers/stripe-cards.adapter';
import { SavedCardPolicyHelper } from '../helpers/saved-card-policy.helper';
import { throwRpcError } from '../helpers/payment-error.helper';

@Injectable()
export class DeleteSavedCardUseCase {
    constructor(
        private readonly dataSource: DataSource,
        @InjectRepository(SavedCard)
        private readonly savedCardRepo: Repository<SavedCard>,
        private readonly stripeAdapter: StripeCardsAdapter,
        private readonly cardPolicy: SavedCardPolicyHelper,
    ) { }

    async execute(params: { travellerId: string; cardId: string }): Promise<{ deleted: boolean }> {
        if (!params.travellerId?.trim()) {
            throwRpcError(ErrorCode.VALIDATION_FAILED, 'Validation failed', [
                {
                    field: 'traveller_id',
                    code: FieldErrorCode.FIELD_REQUIRED,
                    message: 'traveller_id is required',
                },
            ]);
        }

        if (!params.cardId?.trim()) {
            throwRpcError(ErrorCode.VALIDATION_FAILED, 'Validation failed', [
                {
                    field: 'card_id',
                    code: FieldErrorCode.FIELD_REQUIRED,
                    message: 'card_id is required',
                },
            ]);
        }

        // Ownership check: card belonging to another traveller is treated as NOT_FOUND
        const card = await this.savedCardRepo.findOne({
            where: { id: params.cardId, travellerId: params.travellerId },
        });

        if (!card) {
            throwRpcError(ErrorCode.NOT_FOUND, 'Saved card not found', {
                resource: 'saved_card',
                card_id: params.cardId,
            });
        }

        await this.stripeAdapter.detachPaymentMethod(card.stripePaymentMethodId);

        await this.dataSource.transaction(async (em) => {
            await em.delete(SavedCard, { id: card.id, travellerId: params.travellerId });
            await this.cardPolicy.ensureValidDefaultAfterChangeInTx(em, params.travellerId);
        });

        return { deleted: true };
    }
}