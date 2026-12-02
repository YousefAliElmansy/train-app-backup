import { GetOrCreateStripeCustomerHelper } from '../helpers/get-or-create-stripe-customer.helper';
import { StripeCardsAdapter } from '../helpers/stripe-cards.adapter';
import { StartCardSetupUseCase } from './start-card-setup.use-case';

describe('StartCardSetupUseCase', () => {
    let useCase: StartCardSetupUseCase;
    let customerHelperMock: { execute: jest.Mock };
    let stripeAdapterMock: { createSetupIntent: jest.Mock };

    beforeEach(() => {
        customerHelperMock = {
            execute: jest.fn().mockResolvedValue('cus_traveller_1'),
        };

        stripeAdapterMock = {
            createSetupIntent: jest.fn().mockResolvedValue({
                setupIntentId: 'seti_123',
                clientSecret: 'seti_123_secret_abc',
            }),
        };

        useCase = new StartCardSetupUseCase(
            customerHelperMock as unknown as GetOrCreateStripeCustomerHelper,
            stripeAdapterMock as unknown as StripeCardsAdapter,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('should resolve or create Stripe customer and create SetupIntent with travellerId and idempotencyKey', async () => {
        const res = await useCase.execute({
            travellerId: 'trv-1',
            idempotencyKey: 'setup-idem-1',
        });

        expect(customerHelperMock.execute).toHaveBeenCalledWith('trv-1');
        expect(stripeAdapterMock.createSetupIntent).toHaveBeenCalledWith({
            stripeCustomerId: 'cus_traveller_1',
            travellerId: 'trv-1',
            idempotencyKey: 'setup-idem-1',
        });
        expect(res).toEqual({
            setupIntentId: 'seti_123',
            clientSecret: 'seti_123_secret_abc',
        });
    });

    it('should work when idempotencyKey is omitted and clientSecret is null', async () => {
        stripeAdapterMock.createSetupIntent.mockResolvedValueOnce({
            setupIntentId: 'seti_456',
            clientSecret: null,
        });

        const res = await useCase.execute({ travellerId: 'trv-2' });

        expect(customerHelperMock.execute).toHaveBeenCalledWith('trv-2');
        expect(stripeAdapterMock.createSetupIntent).toHaveBeenCalledWith({
            stripeCustomerId: 'cus_traveller_1',
            travellerId: 'trv-2',
            idempotencyKey: undefined,
        });
        expect(res).toEqual({
            setupIntentId: 'seti_456',
            clientSecret: null,
        });
    });

    it('should propagate errors from customerHelper or stripeAdapter', async () => {
        customerHelperMock.execute.mockRejectedValueOnce(new Error('customer lookup failed'));
        await expect(useCase.execute({ travellerId: 'trv-err' })).rejects.toThrow(
            'customer lookup failed',
        );

        stripeAdapterMock.createSetupIntent.mockRejectedValueOnce(new Error('stripe setup failed'));
        await expect(useCase.execute({ travellerId: 'trv-1' })).rejects.toThrow(
            'stripe setup failed',
        );
    });
});