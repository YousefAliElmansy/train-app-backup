import { RpcException } from '@nestjs/microservices';
import { ErrorCode, FieldErrorCode } from '@app/common';
import { ListSavedCardsUseCase } from '../use-cases/list-saved-cards.use-case';
import { StartCardSetupUseCase } from '../use-cases/start-card-setup.use-case';
import {
    ConfirmSavedCardResult,
    ConfirmSavedCardUseCase,
} from '../use-cases/confirm-saved-card.use-case';
import { DeleteSavedCardUseCase } from '../use-cases/delete-saved-card.use-case';
import { SavedCardsService } from './saved-cards.service';

describe('SavedCardsService', () => {
    let service: SavedCardsService;
    let listSavedCardsUseCaseMock: { execute: jest.Mock };
    let startCardSetupUseCaseMock: { execute: jest.Mock };
    let confirmSavedCardUseCaseMock: { execute: jest.Mock };
    let deleteSavedCardUseCaseMock: { execute: jest.Mock };

    const expectValidationFailed = async (
        fn: () => Promise<unknown>,
        field: string,
        message: string,
    ) => {
        try {
            await fn();
            fail('Expected RpcException');
        } catch (err) {
            expect(err).toBeInstanceOf(RpcException);
            const parsed = JSON.parse((err as RpcException).getError() as string);
            expect(parsed).toEqual({
                code: ErrorCode.VALIDATION_FAILED,
                message: 'Validation failed',
                details: [
                    {
                        field,
                        code: FieldErrorCode.FIELD_REQUIRED,
                        message,
                    },
                ],
            });
        }
    };

    beforeEach(() => {
        listSavedCardsUseCaseMock = {
            execute: jest.fn().mockResolvedValue({ cards: [] }),
        };
        startCardSetupUseCaseMock = {
            execute: jest.fn().mockResolvedValue({
                setupIntentId: 'seti_1',
                clientSecret: 'sec_1',
            }),
        };
        confirmSavedCardUseCaseMock = {
            execute: jest.fn().mockResolvedValue({
                confirmed: true,
            } as ConfirmSavedCardResult),
        };
        deleteSavedCardUseCaseMock = {
            execute: jest.fn().mockResolvedValue({ deleted: true }),
        };

        service = new SavedCardsService(
            listSavedCardsUseCaseMock as unknown as ListSavedCardsUseCase,
            startCardSetupUseCaseMock as unknown as StartCardSetupUseCase,
            confirmSavedCardUseCaseMock as unknown as ConfirmSavedCardUseCase,
            deleteSavedCardUseCaseMock as unknown as DeleteSavedCardUseCase,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('listSavedCards', () => {
        it('should throw VALIDATION_FAILED when travellerId is empty or whitespace', async () => {
            await expectValidationFailed(
                () => service.listSavedCards({ travellerId: '   ' }),
                'traveller_id',
                'traveller_id is required',
            );
            expect(listSavedCardsUseCaseMock.execute).not.toHaveBeenCalled();
        });

        it('should delegate to ListSavedCardsUseCase when travellerId is valid', async () => {
            const expected = { cards: [{ id: 'card-1' }] };
            listSavedCardsUseCaseMock.execute.mockResolvedValueOnce(expected);

            const res = await service.listSavedCards({
                travellerId: 'trv-1',
                correlationId: 'corr-1',
            });

            expect(listSavedCardsUseCaseMock.execute).toHaveBeenCalledWith('trv-1');
            expect(res).toEqual(expected);
        });
    });

    describe('startCardSetup', () => {
        it('should throw VALIDATION_FAILED when travellerId is missing', async () => {
            await expectValidationFailed(
                () => service.startCardSetup({ travellerId: '' }),
                'traveller_id',
                'traveller_id is required',
            );
            expect(startCardSetupUseCaseMock.execute).not.toHaveBeenCalled();
        });

        it('should delegate to StartCardSetupUseCase with travellerId and idempotencyKey', async () => {
            const res = await service.startCardSetup({
                travellerId: 'trv-1',
                idempotencyKey: 'idem-setup-1',
                correlationId: 'corr-2',
            });

            expect(startCardSetupUseCaseMock.execute).toHaveBeenCalledWith({
                travellerId: 'trv-1',
                idempotencyKey: 'idem-setup-1',
            });
            expect(res).toEqual({
                setupIntentId: 'seti_1',
                clientSecret: 'sec_1',
            });
        });
    });

    describe('confirmSavedCard', () => {
        it('should throw VALIDATION_FAILED when setupIntentId is empty or whitespace', async () => {
            await expectValidationFailed(
                () => service.confirmSavedCard({ setupIntentId: '  ' }),
                'setup_intent_id',
                'setup_intent_id is required',
            );
            expect(confirmSavedCardUseCaseMock.execute).not.toHaveBeenCalled();
        });

        it('should delegate to ConfirmSavedCardUseCase with setupIntentId and travellerId', async () => {
            const expected = { confirmed: true, card: { id: 'card-1' } };
            confirmSavedCardUseCaseMock.execute.mockResolvedValueOnce(expected);

            const res = await service.confirmSavedCard({
                setupIntentId: 'seti_99',
                travellerId: 'trv-1',
                correlationId: 'corr-3',
            });

            expect(confirmSavedCardUseCaseMock.execute).toHaveBeenCalledWith({
                setupIntentId: 'seti_99',
                travellerId: 'trv-1',
            });
            expect(res).toEqual(expected);
        });
    });

    describe('deleteSavedCard', () => {
        it('should delegate directly to DeleteSavedCardUseCase', async () => {
            const res = await service.deleteSavedCard({
                travellerId: 'trv-1',
                cardId: 'card-1',
                correlationId: 'corr-4',
            });

            expect(deleteSavedCardUseCaseMock.execute).toHaveBeenCalledWith({
                travellerId: 'trv-1',
                cardId: 'card-1',
            });
            expect(res).toEqual({ deleted: true });
        });
    });
});