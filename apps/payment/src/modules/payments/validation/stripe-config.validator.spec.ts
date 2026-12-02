import { ConfigService } from '@nestjs/config';
import { StripeConfigValidator } from './stripe-config.validator';

describe('StripeConfigValidator', () => {
    let validator: StripeConfigValidator;
    let configServiceMock: { get: jest.Mock };

    beforeEach(() => {
        configServiceMock = {
            get: jest.fn().mockReturnValue(undefined),
        };

        validator = new StripeConfigValidator(
            configServiceMock as unknown as ConfigService,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('should return trimmed key when STRIPE_SECRET_KEY has a valid prefix and length', () => {
        configServiceMock.get.mockImplementation((key: string) =>
            key === 'STRIPE_SECRET_KEY' ? '  sk_test_51P0abcDEF123456  ' : undefined,
        );

        expect(() => validator.onModuleInit()).not.toThrow();
        expect(validator.getSecretKey()).toBe('sk_test_51P0abcDEF123456');
    });

    it('should support sk_live_, rk_test_, rk_live_, and fallback to stripe.secretKey', () => {
        for (const validKey of [
            'sk_live_9876543210abcdef',
            'rk_test_abcdef1234567890',
            'rk_live_1122334455667788',
        ]) {
            configServiceMock.get.mockImplementation((key: string) =>
                key === 'stripe.secretKey' ? validKey : undefined,
            );

            expect(validator.getSecretKey()).toBe(validKey);
        }
    });

    it('should throw when key is missing, empty, has invalid prefix, or is shorter than 16 chars', () => {
        const expectedError =
            'Invalid or missing configuration variable [STRIPE_SECRET_KEY]: expected a valid Stripe secret key starting with sk_test_ or sk_live_.';

        for (const invalidKey of [undefined, '', '   ', 'pk_test_1234567890123456', 'invalid_key_123456', 'sk_test_short']) {
            configServiceMock.get.mockImplementation((key: string) =>
                key === 'STRIPE_SECRET_KEY' ? invalidKey : undefined,
            );

            expect(() => validator.onModuleInit()).toThrow(expectedError);
            expect(() => validator.getSecretKey()).toThrow(expectedError);
        }
    });
});