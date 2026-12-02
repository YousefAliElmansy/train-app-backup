import { RpcException } from '@nestjs/microservices';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { ErrorCode, FieldErrorCode } from '@app/common';
import { SavedCard } from '../entities/saved-card.entity';
import { StripeCardsAdapter } from '../helpers/stripe-cards.adapter';
import { SavedCardPolicyHelper } from '../helpers/saved-card-policy.helper';
import { DeleteSavedCardUseCase } from './delete-saved-card.use-case';

describe('DeleteSavedCardUseCase', () => {
    let useCase: DeleteSavedCardUseCase;
    let dataSourceMock: { transaction: jest.Mock };
    let savedCardRepoMock: { findOne: jest.Mock };
    let stripeAdapterMock: { detachPaymentMethod: jest.Mock };
    let cardPolicyMock: { ensureValidDefaultAfterChangeInTx: jest.Mock };
    let txManagerMock: { delete: jest.Mock };

    const createCard = (overrides: Partial<SavedCard> = {}): SavedCard =>
        ({
            id: 'card-1',
            travellerId: 'trv-1',
            stripePaymentMethodId: 'pm_1',
            ...overrides,
        }) as SavedCard;

    const expectRpcPayload = async (
        fn: () => Promise<unknown>,
        expectedPayload: unknown,
    ) => {
        try {
            await fn();
            fail('Expected RpcException');
        } catch (err) {
            expect(err).toBeInstanceOf(RpcException);
            expect(JSON.parse((err as RpcException).getError() as string)).toEqual(expectedPayload);
        }
    };

    beforeEach(() => {
        savedCardRepoMock = {
            findOne: jest.fn().mockResolvedValue(null),
        };

        stripeAdapterMock = {
            detachPaymentMethod: jest.fn().mockResolvedValue(undefined),
        };

        cardPolicyMock = {
            ensureValidDefaultAfterChangeInTx: jest.fn().mockResolvedValue(undefined),
        };

        txManagerMock = {
            delete: jest.fn().mockResolvedValue({ affected: 1 }),
        };

        dataSourceMock = {
            transaction: jest.fn().mockImplementation(async (cb: (em: typeof txManagerMock) => Promise<void>) =>
                cb(txManagerMock),
            ),
        };

        useCase = new DeleteSavedCardUseCase(
            dataSourceMock as unknown as DataSource,
            savedCardRepoMock as unknown as Repository<SavedCard>,
            stripeAdapterMock as unknown as StripeCardsAdapter,
            cardPolicyMock as unknown as SavedCardPolicyHelper,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('input validation', () => {
        it('should throw VALIDATION_FAILED when travellerId is missing or whitespace', async () => {
            await expectRpcPayload(
                () => useCase.execute({ travellerId: '   ', cardId: 'card-1' }),
                {
                    code: ErrorCode.VALIDATION_FAILED,
                    message: 'Validation failed',
                    details: [
                        {
                            field: 'traveller_id',
                            code: FieldErrorCode.FIELD_REQUIRED,
                            message: 'traveller_id is required',
                        },
                    ],
                },
            );
            expect(savedCardRepoMock.findOne).not.toHaveBeenCalled();
        });

        it('should throw VALIDATION_FAILED when cardId is missing or whitespace', async () => {
            await expectRpcPayload(
                () => useCase.execute({ travellerId: 'trv-1', cardId: '' }),
                {
                    code: ErrorCode.VALIDATION_FAILED,
                    message: 'Validation failed',
                    details: [
                        {
                            field: 'card_id',
                            code: FieldErrorCode.FIELD_REQUIRED,
                            message: 'card_id is required',
                        },
                    ],
                },
            );
            expect(savedCardRepoMock.findOne).not.toHaveBeenCalled();
        });
    });

    describe('ownership & deletion', () => {
        it('should throw NOT_FOUND when card does not exist or does not belong to traveller', async () => {
            savedCardRepoMock.findOne.mockResolvedValueOnce(null);

            await expectRpcPayload(
                () => useCase.execute({ travellerId: 'trv-1', cardId: 'card-missing' }),
                {
                    code: ErrorCode.NOT_FOUND,
                    message: 'Saved card not found',
                    details: {
                        resource: 'saved_card',
                        card_id: 'card-missing',
                    },
                },
            );

            expect(savedCardRepoMock.findOne).toHaveBeenCalledWith({
                where: { id: 'card-missing', travellerId: 'trv-1' },
            });
            expect(stripeAdapterMock.detachPaymentMethod).not.toHaveBeenCalled();
            expect(dataSourceMock.transaction).not.toHaveBeenCalled();
        });

        it('should detach payment method on Stripe, delete card in transaction, and ensure valid default card', async () => {
            savedCardRepoMock.findOne.mockResolvedValueOnce(
                createCard({ id: 'card-55', travellerId: 'trv-55', stripePaymentMethodId: 'pm_55' }),
            );

            const res = await useCase.execute({ travellerId: 'trv-55', cardId: 'card-55' });

            expect(stripeAdapterMock.detachPaymentMethod).toHaveBeenCalledWith('pm_55');
            expect(txManagerMock.delete).toHaveBeenCalledWith(SavedCard, {
                id: 'card-55',
                travellerId: 'trv-55',
            });
            expect(cardPolicyMock.ensureValidDefaultAfterChangeInTx).toHaveBeenCalledWith(
                txManagerMock as unknown as EntityManager,
                'trv-55',
            );
            expect(res).toEqual({ deleted: true });
        });
    });
});