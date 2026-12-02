import Stripe from 'stripe';
import { StripeCircuitBreakerHelper } from './stripe-circuit-breaker.helper';
import { StripeConfigValidator } from '../validation/stripe-config.validator';
import { StripeCardsAdapter } from './stripe-cards.adapter';

jest.mock('stripe', () => {
    return jest.fn().mockImplementation(() => ({
        customers: {
            create: jest.fn(),
        },
        setupIntents: {
            create: jest.fn(),
            retrieve: jest.fn(),
        },
        paymentMethods: {
            retrieve: jest.fn(),
            detach: jest.fn(),
        },
    }));
});

describe('StripeCardsAdapter', () => {
    let adapter: StripeCardsAdapter;
    let configValidatorMock: { getSecretKey: jest.Mock };
    let circuitBreakerMock: { execute: jest.Mock };
    let stripeInstanceMock: {
        customers: { create: jest.Mock };
        setupIntents: { create: jest.Mock; retrieve: jest.Mock };
        paymentMethods: { retrieve: jest.Mock; detach: jest.Mock };
    };

    beforeEach(() => {
        jest.clearAllMocks();

        configValidatorMock = {
            getSecretKey: jest.fn().mockReturnValue('sk_test_12345'),
        };

        circuitBreakerMock = {
            execute: jest.fn().mockImplementation(async (_op: string, fn: () => Promise<any>) => fn()),
        };

        adapter = new StripeCardsAdapter(
            configValidatorMock as unknown as StripeConfigValidator,
            circuitBreakerMock as unknown as StripeCircuitBreakerHelper,
        );

        const StripeConstructorMock = Stripe as unknown as jest.Mock;
        stripeInstanceMock = StripeConstructorMock.mock.results[0].value;
    });

    it('should initialize Stripe client with secret key from configValidator', () => {
        expect(configValidatorMock.getSecretKey).toHaveBeenCalledTimes(1);
        expect(Stripe).toHaveBeenCalledWith('sk_test_12345');
    });

    describe('createCustomerForTraveller', () => {
        it('should create a Stripe customer with idempotency key and return customer id', async () => {
            stripeInstanceMock.customers.create.mockResolvedValueOnce({ id: 'cus_traveller_1' });

            const customerId = await adapter.createCustomerForTraveller('trv-1');

            expect(circuitBreakerMock.execute).toHaveBeenCalledWith(
                'customers.create',
                expect.any(Function),
            );
            expect(stripeInstanceMock.customers.create).toHaveBeenCalledWith(
                {
                    metadata: {
                        traveller_id: 'trv-1',
                        service: 'payment',
                    },
                },
                { idempotencyKey: 'enr:stripe-customer:traveller:trv-1' },
            );
            expect(customerId).toBe('cus_traveller_1');
        });
    });

    describe('createSetupIntent', () => {
        it('should create SetupIntent with optional idempotencyKey and return setupIntentId and clientSecret', async () => {
            stripeInstanceMock.setupIntents.create.mockResolvedValueOnce({
                id: 'seti_123',
                client_secret: 'seti_123_secret_abc',
            });

            const res = await adapter.createSetupIntent({
                stripeCustomerId: 'cus_1',
                travellerId: 'trv-1',
                idempotencyKey: 'idem-setup-1',
            });

            expect(circuitBreakerMock.execute).toHaveBeenCalledWith(
                'setupIntents.create',
                expect.any(Function),
            );
            expect(stripeInstanceMock.setupIntents.create).toHaveBeenCalledWith(
                {
                    customer: 'cus_1',
                    automatic_payment_methods: { enabled: true },
                    usage: 'off_session',
                    metadata: { traveller_id: 'trv-1' },
                },
                { idempotencyKey: 'idem-setup-1' },
            );
            expect(res).toEqual({
                setupIntentId: 'seti_123',
                clientSecret: 'seti_123_secret_abc',
            });
        });

        it('should omit request options when idempotencyKey is not provided', async () => {
            stripeInstanceMock.setupIntents.create.mockResolvedValueOnce({
                id: 'seti_456',
                client_secret: null,
            });

            const res = await adapter.createSetupIntent({
                stripeCustomerId: 'cus_1',
                travellerId: 'trv-2',
            });

            expect(stripeInstanceMock.setupIntents.create).toHaveBeenCalledWith(
                {
                    customer: 'cus_1',
                    automatic_payment_methods: { enabled: true },
                    usage: 'off_session',
                    metadata: { traveller_id: 'trv-2' },
                },
                undefined,
            );
            expect(res).toEqual({
                setupIntentId: 'seti_456',
                clientSecret: null,
            });
        });
    });

    describe('retrieveSetupIntent', () => {
        it('should normalize string and expanded object references for customer and payment_method', async () => {
            stripeInstanceMock.setupIntents.retrieve.mockResolvedValueOnce({
                id: 'seti_1',
                status: 'succeeded',
                customer: { id: 'cus_expanded' },
                payment_method: 'pm_card_1',
            });

            const result = await adapter.retrieveSetupIntent('seti_1');

            expect(circuitBreakerMock.execute).toHaveBeenCalledWith(
                'setupIntents.retrieve',
                expect.any(Function),
            );
            expect(result).toEqual({
                id: 'seti_1',
                status: 'succeeded',
                customerId: 'cus_expanded',
                paymentMethodId: 'pm_card_1',
            });
        });

        it('should return null for customerId and paymentMethodId when absent', async () => {
            stripeInstanceMock.setupIntents.retrieve.mockResolvedValueOnce({
                id: 'seti_2',
                status: 'requires_payment_method',
                customer: null,
                payment_method: null,
            });

            const result = await adapter.retrieveSetupIntent('seti_2');

            expect(result).toEqual({
                id: 'seti_2',
                status: 'requires_payment_method',
                customerId: null,
                paymentMethodId: null,
            });
        });
    });

    describe('retrieveCardPaymentMethod', () => {
        it('should return null if payment method is not a card', async () => {
            stripeInstanceMock.paymentMethods.retrieve.mockResolvedValueOnce({
                id: 'pm_bank_1',
                type: 'us_bank_account',
                card: null,
            });

            const result = await adapter.retrieveCardPaymentMethod('pm_bank_1');

            expect(result).toBeNull();
        });

        it('should return normalized card snapshot with trimmed cardholder name', async () => {
            stripeInstanceMock.paymentMethods.retrieve.mockResolvedValueOnce({
                id: 'pm_visa_1',
                type: 'card',
                customer: 'cus_1',
                billing_details: { name: '  Yousef Elmansy  ' },
                card: {
                    fingerprint: 'fp_xyz',
                    brand: 'visa',
                    last4: '4242',
                    exp_month: 8,
                    exp_year: 2028,
                },
            });

            const result = await adapter.retrieveCardPaymentMethod('pm_visa_1');

            expect(circuitBreakerMock.execute).toHaveBeenCalledWith(
                'paymentMethods.retrieve',
                expect.any(Function),
            );
            expect(result).toEqual({
                paymentMethodId: 'pm_visa_1',
                customerId: 'cus_1',
                fingerprint: 'fp_xyz',
                brand: 'visa',
                last4: '4242',
                expMonth: 8,
                expYear: 2028,
                cardholderName: 'Yousef Elmansy',
            });
        });
    });

    describe('detachPaymentMethod', () => {
        it('should call stripe.paymentMethods.detach through circuitBreaker', async () => {
            stripeInstanceMock.paymentMethods.detach.mockResolvedValueOnce({});

            await adapter.detachPaymentMethod('pm_to_detach');

            expect(circuitBreakerMock.execute).toHaveBeenCalledWith(
                'paymentMethods.detach',
                expect.any(Function),
            );
            expect(stripeInstanceMock.paymentMethods.detach).toHaveBeenCalledWith('pm_to_detach');
        });
    });
});