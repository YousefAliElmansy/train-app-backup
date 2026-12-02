import { Repository } from 'typeorm';
import { SavedCard } from '../entities/saved-card.entity';
import { SavedCardPolicyHelper, SavedCardView } from '../helpers/saved-card-policy.helper';
import { ListSavedCardsUseCase } from './list-saved-cards.use-case';

describe('ListSavedCardsUseCase', () => {
    let useCase: ListSavedCardsUseCase;
    let savedCardRepoMock: { find: jest.Mock };
    let cardPolicyMock: {
        resolveDefaultCardId: jest.Mock;
        toView: jest.Mock;
    };

    const createCard = (overrides: Partial<SavedCard> = {}): SavedCard =>
        ({
            id: 'card-1',
            travellerId: 'trv-1',
            brand: 'visa',
            last4: '4242',
            expMonth: 12,
            expYear: 2029,
            isDefault: true,
            ...overrides,
        }) as SavedCard;

    const createView = (id: string, isDefault: boolean): SavedCardView =>
        ({
            id,
            brand: 'visa',
            last4: '4242',
            expMonth: 12,
            expYear: 2029,
            holderName: 'TRAVELLER',
            isDefault,
            isExpired: false,
        }) as SavedCardView;

    beforeEach(() => {
        savedCardRepoMock = {
            find: jest.fn().mockResolvedValue([]),
        };

        cardPolicyMock = {
            resolveDefaultCardId: jest.fn().mockReturnValue(null),
            toView: jest.fn().mockImplementation((card: SavedCard, defaultId: string | null) =>
                createView(card.id, card.id === defaultId),
            ),
        };

        useCase = new ListSavedCardsUseCase(
            savedCardRepoMock as unknown as Repository<SavedCard>,
            cardPolicyMock as unknown as SavedCardPolicyHelper,
        );
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('should return empty cards list when traveller has no saved cards', async () => {
        savedCardRepoMock.find.mockResolvedValueOnce([]);
        cardPolicyMock.resolveDefaultCardId.mockReturnValueOnce(null);

        const res = await useCase.execute('trv-empty');

        expect(savedCardRepoMock.find).toHaveBeenCalledWith({
            where: { travellerId: 'trv-empty' },
            order: { isDefault: 'DESC', createdAt: 'DESC' },
        });
        expect(cardPolicyMock.resolveDefaultCardId).toHaveBeenCalledWith([], expect.any(Date));
        expect(cardPolicyMock.toView).not.toHaveBeenCalled();
        expect(res).toEqual({ cards: [] });
    });

    it('should fetch cards deterministically, resolve default card id with consistent timestamp, and map each card to a view', async () => {
        const fixedNow = new Date('2026-12-02T23:56:00.000Z');
        jest.useFakeTimers().setSystemTime(fixedNow);

        const card1 = createCard({ id: 'card-1', isDefault: true });
        const card2 = createCard({ id: 'card-2', last4: '1111', isDefault: false });
        savedCardRepoMock.find.mockResolvedValueOnce([card1, card2]);
        cardPolicyMock.resolveDefaultCardId.mockReturnValueOnce('card-1');

        const res = await useCase.execute('trv-1');

        expect(cardPolicyMock.resolveDefaultCardId).toHaveBeenCalledWith([card1, card2], fixedNow);
        expect(cardPolicyMock.toView).toHaveBeenCalledTimes(2);
        expect(cardPolicyMock.toView).toHaveBeenNthCalledWith(1, card1, 'card-1', fixedNow);
        expect(cardPolicyMock.toView).toHaveBeenNthCalledWith(2, card2, 'card-1', fixedNow);
        expect(res).toEqual({
            cards: [createView('card-1', true), createView('card-2', false)],
        });
    });
});