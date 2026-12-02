import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SavedCard } from '../entities/saved-card.entity';
import { SavedCardPolicyHelper, SavedCardView } from '../helpers/saved-card-policy.helper';

@Injectable()
export class ListSavedCardsUseCase {
    constructor(
        @InjectRepository(SavedCard)
        private readonly savedCardRepo: Repository<SavedCard>,
        private readonly cardPolicy: SavedCardPolicyHelper,
    ) { }

    async execute(travellerId: string): Promise<{ cards: SavedCardView[] }> {
        // Single deterministic order read strictly from payment's own records (no Stripe call)
        const cards = await this.savedCardRepo.find({
            where: { travellerId },
            order: { isDefault: 'DESC', createdAt: 'DESC' },
        });

        const now = new Date();
        const defaultId = this.cardPolicy.resolveDefaultCardId(cards, now);

        return {
            cards: cards.map((card) => this.cardPolicy.toView(card, defaultId, now)),
        };
    }
}