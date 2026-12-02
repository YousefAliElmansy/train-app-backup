import { Injectable } from '@nestjs/common';
import { ErrorCode, FieldErrorCode } from '@app/common';
import { ListSavedCardsUseCase } from '../use-cases/list-saved-cards.use-case';
import { StartCardSetupUseCase } from '../use-cases/start-card-setup.use-case';
import {
    ConfirmSavedCardResult,
    ConfirmSavedCardUseCase,
} from '../use-cases/confirm-saved-card.use-case';
import { DeleteSavedCardUseCase } from '../use-cases/delete-saved-card.use-case';
import { SavedCardView } from '../helpers/saved-card-policy.helper';
import { throwRpcError } from '../helpers/payment-error.helper';

export interface ListSavedCardsInput {
    travellerId: string;
    correlationId?: string;
}

export interface StartCardSetupInput {
    travellerId: string;
    idempotencyKey?: string;
    correlationId?: string;
}

export interface ConfirmSavedCardInput {
    setupIntentId: string;
    travellerId?: string;
    correlationId?: string;
}

export interface DeleteSavedCardInput {
    travellerId: string;
    cardId: string;
    correlationId?: string;
}

@Injectable()
export class SavedCardsService {
    constructor(
        private readonly listSavedCardsUseCase: ListSavedCardsUseCase,
        private readonly startCardSetupUseCase: StartCardSetupUseCase,
        private readonly confirmSavedCardUseCase: ConfirmSavedCardUseCase,
        private readonly deleteSavedCardUseCase: DeleteSavedCardUseCase,
    ) { }

    async listSavedCards(input: ListSavedCardsInput): Promise<{ cards: SavedCardView[] }> {
        if (!input.travellerId?.trim()) {
            throwRpcError(ErrorCode.VALIDATION_FAILED, 'Validation failed', [
                {
                    field: 'traveller_id',
                    code: FieldErrorCode.FIELD_REQUIRED,
                    message: 'traveller_id is required',
                },
            ]);
        }

        return this.listSavedCardsUseCase.execute(input.travellerId);
    }

    async startCardSetup(
        input: StartCardSetupInput,
    ): Promise<{ setupIntentId: string; clientSecret: string | null }> {
        if (!input.travellerId?.trim()) {
            throwRpcError(ErrorCode.VALIDATION_FAILED, 'Validation failed', [
                {
                    field: 'traveller_id',
                    code: FieldErrorCode.FIELD_REQUIRED,
                    message: 'traveller_id is required',
                },
            ]);
        }

        return this.startCardSetupUseCase.execute({
            travellerId: input.travellerId,
            idempotencyKey: input.idempotencyKey,
        });
    }

    async confirmSavedCard(input: ConfirmSavedCardInput): Promise<ConfirmSavedCardResult> {
        if (!input.setupIntentId?.trim()) {
            throwRpcError(ErrorCode.VALIDATION_FAILED, 'Validation failed', [
                {
                    field: 'setup_intent_id',
                    code: FieldErrorCode.FIELD_REQUIRED,
                    message: 'setup_intent_id is required',
                },
            ]);
        }

        return this.confirmSavedCardUseCase.execute({
            setupIntentId: input.setupIntentId,
            travellerId: input.travellerId,
        });
    }

    async deleteSavedCard(input: DeleteSavedCardInput): Promise<{ deleted: boolean }> {
        return this.deleteSavedCardUseCase.execute({
            travellerId: input.travellerId,
            cardId: input.cardId,
        });
    }
}