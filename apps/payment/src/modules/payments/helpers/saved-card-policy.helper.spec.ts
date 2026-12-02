import { EntityManager } from 'typeorm';
import { SavedCard } from '../entities/saved-card.entity';
import { SavedCardPolicyHelper } from './saved-card-policy.helper';

describe('SavedCardPolicyHelper', () => {
    let helper: SavedCardPolicyHelper;
    let emMock: {
        update: jest.Mock;
        find: jest.Mock;
    };

    const referenceNow = new Date('2026-06-15T12:00:00.000Z'); // UTC year 2026, month 6

    const createCard = (overrides: Partial<SavedCard> = {}): SavedCard =>
        ({
            id: 'card-1',
            travellerId: 'trv-1',
            brand: 'visa',
            last4: '4242',
            expMonth: 12,
            expYear: 2027,
            holderName: 'Yousef Elmansy',
            isDefault: false,
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            ...overrides,
        }) as SavedCard;

    beforeEach(() => {
        helper = new SavedCardPolicyHelper();
        emMock = {
            update: jest.fn().mockResolvedValue({ affected: 1 }),
            find: jest.fn().mockResolvedValue([]),
        };
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('isCardExpired', () => {
        it('should return true when expYear is before current UTC year', () => {
            expect(helper.isCardExpired(12, 2025, referenceNow)).toBe(true);
            expect(helper.isCardExpired(1, 2020, referenceNow)).toBe(true);
        });

        it('should return true when expYear equals current UTC year and expMonth is before current UTC month', () => {
            expect(helper.isCardExpired(5, 2026, referenceNow)).toBe(true);
            expect(helper.isCardExpired(1, 2026, referenceNow)).toBe(true);
        });

        it('should return false when card expires in current UTC month or any future month/year', () => {
            expect(helper.isCardExpired(6, 2026, referenceNow)).toBe(false);
            expect(helper.isCardExpired(7, 2026, referenceNow)).toBe(false);
            expect(helper.isCardExpired(1, 2027, referenceNow)).toBe(false);
        });
    });

    describe('formatHolderName', () => {
        it('should extract first word of holderName and append last4', () => {
            expect(helper.formatHolderName('Yousef Abdelhamid Elmansy', '4242')).toBe(
                'Yousef ****4242',
            );
            expect(helper.formatHolderName('  Mona   Ali ', '9999')).toBe('Mona ****9999');
        });

        it('should fallback to Cardholder when holderName is null, undefined, or blank', () => {
            expect(helper.formatHolderName(null, '1111')).toBe('Cardholder ****1111');
            expect(helper.formatHolderName(undefined, '2222')).toBe('Cardholder ****2222');
            expect(helper.formatHolderName('   ', '3333')).toBe('Cardholder ****3333');
        });
    });

    describe('toView', () => {
        it('should map valid non-default card with canPay=true and isDefault=false', () => {
            const card = createCard({ id: 'card-1', isDefault: false });
            const view = helper.toView(card, 'card-2', referenceNow);

            expect(view).toEqual({
                id: 'card-1',
                brand: 'visa',
                last4: '4242',
                expMonth: 12,
                expYear: 2027,
                holderName: 'Yousef Elmansy',
                isDefault: false,
                isExpired: false,
                canPay: true,
            });
        });

        it('should set isDefault=true when card is valid and matches effectiveDefaultId', () => {
            const card = createCard({ id: 'card-1' });
            const view = helper.toView(card, 'card-1', referenceNow);

            expect(view.isDefault).toBe(true);
            expect(view.isExpired).toBe(false);
            expect(view.canPay).toBe(true);
        });

        it('should force isDefault=false and canPay=false when card is expired even if id matches effectiveDefaultId', () => {
            const expiredCard = createCard({
                id: 'card-expired',
                expMonth: 4,
                expYear: 2026,
            });
            const view = helper.toView(expiredCard, 'card-expired', referenceNow);

            expect(view.isExpired).toBe(true);
            expect(view.canPay).toBe(false);
            expect(view.isDefault).toBe(false);
        });
    });

    describe('resolveDefaultCardId', () => {
        it('should return null when cards list is empty or all cards are expired', () => {
            expect(helper.resolveDefaultCardId([], referenceNow)).toBeNull();

            const expiredOnly = [
                createCard({ id: 'c-old', expMonth: 3, expYear: 2026 }),
                createCard({ id: 'c-older', expMonth: 12, expYear: 2024 }),
            ];
            expect(helper.resolveDefaultCardId(expiredOnly, referenceNow)).toBeNull();
        });

        it('should return flagged default valid card id when present', () => {
            const cards = [
                createCard({
                    id: 'c-newest',
                    isDefault: false,
                    createdAt: new Date('2026-05-01T00:00:00.000Z'),
                }),
                createCard({
                    id: 'c-flagged',
                    isDefault: true,
                    createdAt: new Date('2026-02-01T00:00:00.000Z'),
                }),
            ];

            expect(helper.resolveDefaultCardId(cards, referenceNow)).toBe('c-flagged');
        });

        it('should ignore isDefault flag on expired cards and pick newest valid card instead', () => {
            const cards = [
                createCard({
                    id: 'c-expired-default',
                    isDefault: true,
                    expMonth: 1,
                    expYear: 2025,
                    createdAt: new Date('2026-06-01T00:00:00.000Z'),
                }),
                createCard({
                    id: 'c-valid-older',
                    isDefault: false,
                    createdAt: new Date('2026-01-10T00:00:00.000Z'),
                }),
                createCard({
                    id: 'c-valid-newer',
                    isDefault: false,
                    createdAt: new Date('2026-04-20T00:00:00.000Z'),
                }),
            ];

            expect(helper.resolveDefaultCardId(cards, referenceNow)).toBe('c-valid-newer');
        });
    });

    describe('setAsDefaultInTx', () => {
        it('should clear default flag on all traveller cards and set default on target card', async () => {
            await helper.setAsDefaultInTx(
                emMock as unknown as EntityManager,
                'trv-10',
                'card-target',
            );

            expect(emMock.update).toHaveBeenNthCalledWith(
                1,
                SavedCard,
                { travellerId: 'trv-10' },
                { isDefault: false },
            );
            expect(emMock.update).toHaveBeenNthCalledWith(
                2,
                SavedCard,
                { id: 'card-target', travellerId: 'trv-10' },
                { isDefault: true },
            );
        });
    });

    describe('ensureValidDefaultAfterChangeInTx', () => {
        it('should set newest valid card as default after clearing existing flags', async () => {
            emMock.find.mockResolvedValueOnce([
                createCard({
                    id: 'card-expired-latest',
                    expMonth: 2,
                    expYear: 2026,
                    createdAt: new Date('2026-06-01T00:00:00.000Z'),
                }),
                createCard({
                    id: 'card-valid-latest',
                    expMonth: 9,
                    expYear: 2027,
                    createdAt: new Date('2026-05-01T00:00:00.000Z'),
                }),
                createCard({
                    id: 'card-valid-older',
                    expMonth: 11,
                    expYear: 2027,
                    createdAt: new Date('2026-03-01T00:00:00.000Z'),
                }),
            ]);

            await helper.ensureValidDefaultAfterChangeInTx(
                emMock as unknown as EntityManager,
                'trv-10',
                referenceNow,
            );

            expect(emMock.find).toHaveBeenCalledWith(SavedCard, {
                where: { travellerId: 'trv-10' },
                order: { createdAt: 'DESC' },
            });
            expect(emMock.update).toHaveBeenNthCalledWith(
                1,
                SavedCard,
                { travellerId: 'trv-10' },
                { isDefault: false },
            );
            expect(emMock.update).toHaveBeenNthCalledWith(
                2,
                SavedCard,
                { id: 'card-valid-latest', travellerId: 'trv-10' },
                { isDefault: true },
            );
        });

        it('should leave all cards non-default when no valid cards remain', async () => {
            emMock.find.mockResolvedValueOnce([
                createCard({ id: 'card-exp-1', expMonth: 1, expYear: 2026 }),
            ]);

            await helper.ensureValidDefaultAfterChangeInTx(
                emMock as unknown as EntityManager,
                'trv-10',
                referenceNow,
            );

            expect(emMock.update).toHaveBeenCalledTimes(1);
            expect(emMock.update).toHaveBeenCalledWith(
                SavedCard,
                { travellerId: 'trv-10' },
                { isDefault: false },
            );
        });
    });
});