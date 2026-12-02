import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { SavedCard } from '../entities/saved-card.entity';
import { StripeCustomer } from '../entities/stripe-customer.entity';
import { SavedCardPolicyHelper, SavedCardView } from '../helpers/saved-card-policy.helper';
import { StripeCardsAdapter } from '../helpers/stripe-cards.adapter';


export interface ConfirmSavedCardResult {
    confirmed: boolean;
    alreadySaved: boolean;
    card: SavedCardView | null;
}

@Injectable()
export class ConfirmSavedCardUseCase {
    private readonly logger = new Logger(ConfirmSavedCardUseCase.name);

    constructor(
        private readonly dataSource: DataSource,
        @InjectRepository(SavedCard)
        private readonly savedCardRepo: Repository<SavedCard>,
        @InjectRepository(StripeCustomer)
        private readonly customerRepo: Repository<StripeCustomer>,
        private readonly stripeAdapter: StripeCardsAdapter,
        private readonly cardPolicy: SavedCardPolicyHelper,
    ) { }

    async execute(params: {
        setupIntentId: string;
        travellerId?: string;
    }): Promise<ConfirmSavedCardResult> {
        const intent = await this.stripeAdapter.retrieveSetupIntent(params.setupIntentId);

        if (intent.status !== 'succeeded' || !intent.paymentMethodId) {
            return {
                confirmed: false,
                alreadySaved: false,
                card: null,
            };
        }

        const customerRecord = intent.customerId
            ? await this.customerRepo.findOne({ where: { stripeCustomerId: intent.customerId } })
            : null;

        if (!customerRecord) {
            this.logger.warn(
                `SetupIntent [${intent.id}] succeeded for unknown customer [${intent.customerId ?? 'none'}]; ignoring.`,
            );
            return {
                confirmed: false,
                alreadySaved: false,
                card: null,
            };
        }

        if (params.travellerId && customerRecord.travellerId !== params.travellerId) {
            return {
                confirmed: false,
                alreadySaved: false,
                card: null,
            };
        }

        const cardSnap = await this.stripeAdapter.retrieveCardPaymentMethod(intent.paymentMethodId);
        if (!cardSnap) {
            return {
                confirmed: false,
                alreadySaved: false,
                card: null,
            };
        }

        const travellerId = customerRecord.travellerId;
        const now = new Date();
        const expired = this.cardPolicy.isCardExpired(cardSnap.expMonth, cardSnap.expYear, now);
        const holderName = this.cardPolicy.formatHolderName(cardSnap.cardholderName, cardSnap.last4);

        const existingCard = await this.findExistingCard(
            travellerId,
            cardSnap.paymentMethodId,
            cardSnap.fingerprint,
        );

        if (existingCard) {
            const allCards = await this.savedCardRepo.find({
                where: { travellerId },
                order: { isDefault: 'DESC', createdAt: 'DESC' },
            });
            const defaultId = this.cardPolicy.resolveDefaultCardId(allCards, now);
            return {
                confirmed: true,
                alreadySaved: true,
                card: this.cardPolicy.toView(existingCard, defaultId, now),
            };
        }

        try {
            const saved = await this.dataSource.transaction(async (em) => {
                const recheck = await this.findExistingCardInTx(
                    em,
                    travellerId,
                    cardSnap.paymentMethodId,
                    cardSnap.fingerprint,
                );
                if (recheck) {
                    return { entity: recheck, wasAlreadySaved: true };
                }

                const created = await em.save(
                    SavedCard,
                    em.create(SavedCard, {
                        travellerId,
                        stripeCustomerId: customerRecord.stripeCustomerId,
                        stripePaymentMethodId: cardSnap.paymentMethodId,
                        cardFingerprint: cardSnap.fingerprint,
                        brand: cardSnap.brand,
                        last4: cardSnap.last4,
                        expMonth: cardSnap.expMonth,
                        expYear: cardSnap.expYear,
                        holderName,
                        isDefault: !expired,
                    }),
                );

                if (!expired) {
                    await this.cardPolicy.setAsDefaultInTx(em, travellerId, created.id);
                    created.isDefault = true;
                }

                return { entity: created, wasAlreadySaved: false };
            });

            const allCards = await this.savedCardRepo.find({
                where: { travellerId },
                order: { isDefault: 'DESC', createdAt: 'DESC' },
            });
            const defaultId = this.cardPolicy.resolveDefaultCardId(allCards, now);

            return {
                confirmed: true,
                alreadySaved: saved.wasAlreadySaved,
                card: this.cardPolicy.toView(saved.entity, defaultId, now),
            };
        } catch (err: any) {
            const pgCode = err?.code ?? err?.driverError?.code;
            if (pgCode === '23505') {
                const duplicate = await this.findExistingCard(
                    travellerId,
                    cardSnap.paymentMethodId,
                    cardSnap.fingerprint,
                );
                if (duplicate) {
                    const allCards = await this.savedCardRepo.find({
                        where: { travellerId },
                        order: { isDefault: 'DESC', createdAt: 'DESC' },
                    });
                    const defaultId = this.cardPolicy.resolveDefaultCardId(allCards, now);
                    return {
                        confirmed: true,
                        alreadySaved: true,
                        card: this.cardPolicy.toView(duplicate, defaultId, now),
                    };
                }
            }
            throw err;
        }
    }

    private async findExistingCard(
        travellerId: string,
        paymentMethodId: string,
        fingerprint: string | null,
    ): Promise<SavedCard | null> {
        const byPm = await this.savedCardRepo.findOne({
            where: { stripePaymentMethodId: paymentMethodId },
        });
        if (byPm) return byPm;

        if (fingerprint) {
            return this.savedCardRepo.findOne({
                where: { travellerId, cardFingerprint: fingerprint },
            });
        }
        return null;
    }

    private async findExistingCardInTx(
        em: DataSource['manager'],
        travellerId: string,
        paymentMethodId: string,
        fingerprint: string | null,
    ): Promise<SavedCard | null> {
        const byPm = await em.findOne(SavedCard, {
            where: { stripePaymentMethodId: paymentMethodId },
        });
        if (byPm) return byPm;

        if (fingerprint) {
            return em.findOne(SavedCard, {
                where: { travellerId, cardFingerprint: fingerprint },
            });
        }
        return null;
    }
}