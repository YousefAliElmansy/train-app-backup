import { DataSource, EntityManager, Repository } from 'typeorm';
import { SavedCard } from '../entities/saved-card.entity';
import { StripeCustomer } from '../entities/stripe-customer.entity';
import { SavedCardPolicyHelper, SavedCardView } from '../helpers/saved-card-policy.helper';
import { StripeCardsAdapter } from '../helpers/stripe-cards.adapter';
import { ConfirmSavedCardUseCase } from './confirm-saved-card.use-case';

describe('ConfirmSavedCardUseCase', () => {
    let useCase: ConfirmSavedCardUseCase;
    let dataSourceMock: { transaction: jest.Mock };
    let savedCardRepoMock: { findOne: jest.Mock; find: jest.Mock };
    let customerRepoMock: { findOne: jest.Mock };
    let stripeAdapterMock: {
        retrieveSetupIntent: jest.Mock;
        retrieveCardPaymentMethod: jest.Mock;
    };
    let cardPolicyMock: {
        isCardExpired: jest.Mock;
        formatHolderName: jest.Mock;
        resolveDefaultCardId: jest.Mock;
        setAsDefaultInTx: jest.Mock;
        toView: jest.Mock;
    };
    let txManagerMock: {
        findOne: jest.Mock;
        create: jest.Mock;
        save: jest.Mock;
    };

    const createCard = (overrides: Partial<SavedCard> = {}): SavedCard =>
        ({
            id: 'card-1',
            travellerId: 'trv-1',
            stripeCustomerId: 'cus_1',
            stripePaymentMethodId: 'pm_1',
            cardFingerprint: 'fp_1',
            brand: 'visa',
            last4: '4242',
            expMonth: 12,
            expYear: 2029,
            holderName: 'YOUSEF MANSY',
            isDefault: true,
            ...overrides,
        }) as SavedCard;

    const createView = (overrides: Partial<SavedCardView> = {}): SavedCardView =>
        ({
            id: 'card-1',
            brand: 'visa',
            last4: '4242',
            expMonth: 12,
            expYear: 2029,
            holderName: 'YOUSEF MANSY',
            isDefault: true,
            isExpired: false,
            ...overrides,
        }) as SavedCardView;

    beforeEach(() => {
        savedCardRepoMock = {
            findOne: jest.fn().mockResolvedValue(null),
            find: jest.fn().mockResolvedValue([]),
        };

        customerRepoMock = {
            findOne: jest.fn().mockResolvedValue({
                id: 'cust-row-1',
                travellerId: 'trv-1',
                stripeCustomerId: 'cus_1',
            } as StripeCustomer),
        };

        stripeAdapterMock = {
            retrieveSetupIntent: jest.fn().mockResolvedValue({
                id: 'seti_1',
                status: 'succeeded',
                customerId: 'cus_1',
                paymentMethodId: 'pm_1',
            }),
            retrieveCardPaymentMethod: jest.fn().mockResolvedValue({
                paymentMethodId: 'pm_1',
                fingerprint: 'fp_1',
                brand: 'visa',
                last4: '4242',
                expMonth: 12,
                expYear: 2029,
                cardholderName: 'Yousef Mansy',
            }),
        };

        cardPolicyMock = {
            isCardExpired: jest.fn().mockReturnValue(false),
            formatHolderName: jest.fn().mockReturnValue('YOUSEF MANSY'),
            resolveDefaultCardId: jest.fn().mockReturnValue('card-1'),
            setAsDefaultInTx: jest.fn().mockResolvedValue(undefined),
            toView: jest.fn().mockImplementation((card) => createView({ id: card.id })),
        };

        txManagerMock = {
            findOne: jest.fn().mockResolvedValue(null),
            create: jest.fn().mockImplementation((_Entity, dto) => ({ id: 'card-new', ...dto })),
            save: jest.fn().mockImplementation(async (_Entity, entity) => entity),
        };

        dataSourceMock = {
            transaction: jest.fn().mockImplementation(async (cb: (em: typeof txManagerMock) => Promise<any>) =>
                cb(txManagerMock),
            ),
        };

        useCase = new ConfirmSavedCardUseCase(
            dataSourceMock as unknown as DataSource,
            savedCardRepoMock as unknown as Repository<SavedCard>,
            customerRepoMock as unknown as Repository<StripeCustomer>,
            stripeAdapterMock as unknown as StripeCardsAdapter,
            cardPolicyMock as unknown as SavedCardPolicyHelper,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('should return unconfirmed when setup intent is not succeeded or has no paymentMethodId', async () => {
        stripeAdapterMock.retrieveSetupIntent.mockResolvedValueOnce({
            id: 'seti_1',
            status: 'requires_payment_method',
            customerId: 'cus_1',
            paymentMethodId: 'pm_1',
        });

        await expect(useCase.execute({ setupIntentId: 'seti_1' })).resolves.toEqual({
            confirmed: false,
            alreadySaved: false,
            card: null,
        });

        stripeAdapterMock.retrieveSetupIntent.mockResolvedValueOnce({
            id: 'seti_2',
            status: 'succeeded',
            customerId: 'cus_1',
            paymentMethodId: null,
        });

        await expect(useCase.execute({ setupIntentId: 'seti_2' })).resolves.toEqual({
            confirmed: false,
            alreadySaved: false,
            card: null,
        });
    });

    it('should return unconfirmed when customer record is unknown or travellerId mismatches', async () => {
        customerRepoMock.findOne.mockResolvedValueOnce(null);
        await expect(useCase.execute({ setupIntentId: 'seti_1' })).resolves.toEqual({
            confirmed: false,
            alreadySaved: false,
            card: null,
        });

        customerRepoMock.findOne.mockResolvedValueOnce({
            travellerId: 'trv-owner',
            stripeCustomerId: 'cus_1',
        });
        await expect(
            useCase.execute({ setupIntentId: 'seti_1', travellerId: 'trv-other' }),
        ).resolves.toEqual({
            confirmed: false,
            alreadySaved: false,
            card: null,
        });
    });

    it('should return unconfirmed when card payment method details cannot be retrieved', async () => {
        stripeAdapterMock.retrieveCardPaymentMethod.mockResolvedValueOnce(null);

        await expect(useCase.execute({ setupIntentId: 'seti_1' })).resolves.toEqual({
            confirmed: false,
            alreadySaved: false,
            card: null,
        });
    });

    it('should return existing card with alreadySaved=true when matched by paymentMethodId or fingerprint', async () => {
        const existing = createCard({ id: 'card-existing' });
        savedCardRepoMock.findOne.mockResolvedValueOnce(existing);
        savedCardRepoMock.find.mockResolvedValueOnce([existing]);

        const res = await useCase.execute({ setupIntentId: 'seti_1', travellerId: 'trv-1' });

        expect(res).toEqual({
            confirmed: true,
            alreadySaved: true,
            card: createView({ id: 'card-existing' }),
        });
        expect(dataSourceMock.transaction).not.toHaveBeenCalled();
    });

    it('should create and set as default inside transaction when card is new and non-expired', async () => {
        const allCards = [createCard({ id: 'card-new' })];
        savedCardRepoMock.find.mockResolvedValueOnce(allCards);

        const res = await useCase.execute({ setupIntentId: 'seti_1', travellerId: 'trv-1' });

        expect(txManagerMock.save).toHaveBeenCalledWith(
            SavedCard,
            expect.objectContaining({
                travellerId: 'trv-1',
                stripeCustomerId: 'cus_1',
                stripePaymentMethodId: 'pm_1',
                cardFingerprint: 'fp_1',
                brand: 'visa',
                last4: '4242',
                expMonth: 12,
                expYear: 2029,
                holderName: 'YOUSEF MANSY',
                isDefault: true,
            }),
        );
        expect(cardPolicyMock.setAsDefaultInTx).toHaveBeenCalledWith(
            txManagerMock as unknown as EntityManager,
            'trv-1',
            'card-new',
        );
        expect(res).toEqual({
            confirmed: true,
            alreadySaved: false,
            card: createView({ id: 'card-new' }),
        });
    });

    it('should create card with isDefault=false and skip setAsDefaultInTx when card is expired', async () => {
        cardPolicyMock.isCardExpired.mockReturnValueOnce(true);
        const expiredCard = createCard({ id: 'card-exp', isDefault: false });
        savedCardRepoMock.find.mockResolvedValueOnce([expiredCard]);

        const res = await useCase.execute({ setupIntentId: 'seti_1' });

        expect(txManagerMock.save).toHaveBeenCalledWith(
            SavedCard,
            expect.objectContaining({ isDefault: false }),
        );
        expect(cardPolicyMock.setAsDefaultInTx).not.toHaveBeenCalled();
        expect(res.confirmed).toBe(true);
        expect(res.alreadySaved).toBe(false);
    });

    it('should detect duplicate inside transaction recheck and return alreadySaved=true', async () => {
        const raceCard = createCard({ id: 'card-race' });
        txManagerMock.findOne.mockResolvedValueOnce(raceCard);
        savedCardRepoMock.find.mockResolvedValueOnce([raceCard]);

        const res = await useCase.execute({ setupIntentId: 'seti_1' });

        expect(res).toEqual({
            confirmed: true,
            alreadySaved: true,
            card: createView({ id: 'card-race' }),
        });
        expect(txManagerMock.save).not.toHaveBeenCalled();
    });

    it('should recover gracefully on Postgres unique violation (23505) and rethrow non-23505 errors', async () => {
        const duplicateCard = createCard({ id: 'card-dup' });
        dataSourceMock.transaction.mockRejectedValueOnce({ driverError: { code: '23505' } });
        savedCardRepoMock.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(duplicateCard);
        savedCardRepoMock.find.mockResolvedValueOnce([duplicateCard]);

        const res = await useCase.execute({ setupIntentId: 'seti_1' });
        expect(res).toEqual({
            confirmed: true,
            alreadySaved: true,
            card: createView({ id: 'card-dup' }),
        });

        const fatalError = new Error('connection lost');
        dataSourceMock.transaction.mockRejectedValueOnce(fatalError);
        await expect(useCase.execute({ setupIntentId: 'seti_1' })).rejects.toThrow('connection lost');
    });
});