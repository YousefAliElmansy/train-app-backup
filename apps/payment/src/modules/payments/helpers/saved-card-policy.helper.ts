import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { SavedCard } from '../entities/saved-card.entity';

export interface SavedCardView {
    id: string;
    brand: string;
    last4: string;
    expMonth: number;
    expYear: number;
    holderName: string;
    isDefault: boolean;
    isExpired: boolean;
    canPay: boolean;
}

@Injectable()
export class SavedCardPolicyHelper {
    isCardExpired(expMonth: number, expYear: number, now: Date = new Date()): boolean {
        const currentYear = now.getUTCFullYear();
        const currentMonth = now.getUTCMonth() + 1;
        if (expYear < currentYear) return true;
        if (expYear === currentYear && expMonth < currentMonth) return true;
        return false;
    }

    formatHolderName(rawName: string | null | undefined, last4: string): string {
        const clean = (rawName ?? '').trim();
        const firstWord = clean ? clean.split(/\s+/)[0] : 'Cardholder';
        return `${firstWord} ****${last4}`;
    }

    toView(card: SavedCard, effectiveDefaultId: string | null, now: Date = new Date()): SavedCardView {
        const expired = this.isCardExpired(card.expMonth, card.expYear, now);
        const canPay = !expired;
        return {
            id: card.id,
            brand: card.brand,
            last4: card.last4,
            expMonth: card.expMonth,
            expYear: card.expYear,
            holderName: card.holderName,
            isDefault: !expired && card.id === effectiveDefaultId,
            isExpired: expired,
            canPay,
        };
    }

    resolveDefaultCardId(cards: SavedCard[], now: Date = new Date()): string | null {
        const validCards = cards.filter((c) => !this.isCardExpired(c.expMonth, c.expYear, now));
        if (validCards.length === 0) return null;

        const flagged = validCards.find((c) => c.isDefault);
        if (flagged) return flagged.id;

        // Rule: newest valid card becomes default if none is flagged
        const sorted = [...validCards].sort(
            (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
        );
        return sorted[0].id;
    }

    async setAsDefaultInTx(em: EntityManager, travellerId: string, cardId: string): Promise<void> {
        await em.update(SavedCard, { travellerId }, { isDefault: false });
        await em.update(SavedCard, { id: cardId, travellerId }, { isDefault: true });
    }

    async ensureValidDefaultAfterChangeInTx(
        em: EntityManager,
        travellerId: string,
        now: Date = new Date(),
    ): Promise<void> {
        const cards = await em.find(SavedCard, {
            where: { travellerId },
            order: { createdAt: 'DESC' },
        });

        const validCards = cards.filter((c) => !this.isCardExpired(c.expMonth, c.expYear, now));
        const chosenId = validCards[0]?.id ?? null;

        await em.update(SavedCard, { travellerId }, { isDefault: false });
        if (chosenId) {
            await em.update(SavedCard, { id: chosenId, travellerId }, { isDefault: true });
        }
    }
}