import { DataSource, Repository } from 'typeorm';
import { StripeCustomer } from '../entities/stripe-customer.entity';
import { StripeCardsAdapter } from './stripe-cards.adapter';
import { GetOrCreateStripeCustomerHelper } from './get-or-create-stripe-customer.helper';

describe('GetOrCreateStripeCustomerHelper', () => {
    let helper: GetOrCreateStripeCustomerHelper;
    let customerRepoMock: { findOne: jest.Mock };
    let stripeAdapterMock: { createCustomerForTraveller: jest.Mock };
    let emMock: {
        findOne: jest.Mock;
        create: jest.Mock;
        save: jest.Mock;
    };
    let dataSourceMock: { transaction: jest.Mock };

    beforeEach(() => {
        customerRepoMock = {
            findOne: jest.fn(),
        };

        stripeAdapterMock = {
            createCustomerForTraveller: jest.fn().mockResolvedValue('cus_stripe_new_123'),
        };

        emMock = {
            findOne: jest.fn().mockResolvedValue(null),
            create: jest.fn().mockImplementation((_Entity, data) => ({ ...data })),
            save: jest.fn().mockImplementation(async (_Entity, entity) => entity),
        };

        dataSourceMock = {
            transaction: jest.fn().mockImplementation(async (cb: (em: typeof emMock) => Promise<void>) =>
                cb(emMock),
            ),
        };

        helper = new GetOrCreateStripeCustomerHelper(
            dataSourceMock as unknown as DataSource,
            customerRepoMock as unknown as Repository<StripeCustomer>,
            stripeAdapterMock as unknown as StripeCardsAdapter,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('should return existing stripeCustomerId immediately without calling Stripe or starting a transaction', async () => {
        customerRepoMock.findOne.mockResolvedValueOnce({
            travellerId: 'trv-1',
            stripeCustomerId: 'cus_existing_999',
        });

        const result = await helper.execute('trv-1');

        expect(customerRepoMock.findOne).toHaveBeenCalledTimes(1);
        expect(customerRepoMock.findOne).toHaveBeenCalledWith({
            where: { travellerId: 'trv-1' },
        });
        expect(stripeAdapterMock.createCustomerForTraveller).not.toHaveBeenCalled();
        expect(dataSourceMock.transaction).not.toHaveBeenCalled();
        expect(result).toBe('cus_existing_999');
    });

    it('should create Stripe customer, persist inside a transaction, and return final stripeCustomerId', async () => {
        const createdEntity = {
            travellerId: 'trv-2',
            stripeCustomerId: 'cus_stripe_new_123',
        };
        emMock.create.mockReturnValueOnce(createdEntity);

        customerRepoMock.findOne
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({
                travellerId: 'trv-2',
                stripeCustomerId: 'cus_stripe_new_123',
            });

        const result = await helper.execute('trv-2');

        expect(stripeAdapterMock.createCustomerForTraveller).toHaveBeenCalledWith('trv-2');
        expect(emMock.findOne).toHaveBeenCalledWith(StripeCustomer, {
            where: { travellerId: 'trv-2' },
        });
        expect(emMock.create).toHaveBeenCalledWith(StripeCustomer, {
            travellerId: 'trv-2',
            stripeCustomerId: 'cus_stripe_new_123',
        });
        expect(emMock.save).toHaveBeenCalledWith(StripeCustomer, createdEntity);
        expect(result).toBe('cus_stripe_new_123');
    });

    it('should skip inserting inside transaction when recheck finds an existing record', async () => {
        emMock.findOne.mockResolvedValueOnce({
            travellerId: 'trv-3',
            stripeCustomerId: 'cus_race_winner',
        });

        customerRepoMock.findOne
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({
                travellerId: 'trv-3',
                stripeCustomerId: 'cus_race_winner',
            });

        const result = await helper.execute('trv-3');

        expect(emMock.save).not.toHaveBeenCalled();
        expect(result).toBe('cus_race_winner');
    });

    it('should swallow unique violation (23505) from concurrent insert and return persisted customer', async () => {
        const dupErr = Object.assign(new Error('duplicate key value'), {
            driverError: { code: '23505' },
        });
        emMock.save.mockRejectedValueOnce(dupErr);

        customerRepoMock.findOne
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({
                travellerId: 'trv-4',
                stripeCustomerId: 'cus_concurrent_4',
            });

        const result = await helper.execute('trv-4');

        expect(result).toBe('cus_concurrent_4');
    });

    it('should rethrow non-23505 database errors', async () => {
        const dbErr = Object.assign(new Error('connection lost'), { code: '08006' });
        emMock.save.mockRejectedValueOnce(dbErr);
        customerRepoMock.findOne.mockResolvedValueOnce(null);

        await expect(helper.execute('trv-5')).rejects.toThrow('connection lost');
        expect(customerRepoMock.findOne).toHaveBeenCalledTimes(1);
    });

    it('should throw an error if finalRecord is still null after transaction', async () => {
        customerRepoMock.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(null);

        await expect(helper.execute('trv-6')).rejects.toThrow(
            'Failed to resolve Stripe customer for traveller [trv-6]',
        );
    });
});