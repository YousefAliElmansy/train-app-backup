import * as Joi from 'joi';

const whenStripeRequired = (schema: Joi.Schema) =>
    Joi.when('PAYMENT_MODE', {
        is: 'stripe',
        then: schema.required(),
        otherwise: schema.optional().allow(''),
    });

export const configValidationSchema = Joi.object({
    NODE_ENV: Joi.string().valid('development', 'production', 'test').default('development'),
    PAYMENT_PORT: Joi.number().default(50055),
    PAYMENT_MODE: Joi.string().valid('test-double', 'stripe').default('test-double'),

    DB_HOST: Joi.when('PAYMENT_MODE', { is: 'stripe', then: Joi.string().required(), otherwise: Joi.string().optional() }),
    DB_PORT: Joi.number().default(5432),
    DB_USER: Joi.when('PAYMENT_MODE', { is: 'stripe', then: Joi.string().required(), otherwise: Joi.string().optional() }),
    DB_PASS: Joi.when('PAYMENT_MODE', { is: 'stripe', then: Joi.string().required(), otherwise: Joi.string().optional() }),
    DB_NAME: Joi.string().default('payment_db'),

    INVENTORY_GRPC_URL: Joi.string().default('inventory:50053'),
    RABBITMQ_URL: Joi.string().default('amqp://guest:guest@rabbitmq:5672'),

    STRIPE_SECRET_KEY: whenStripeRequired(
        Joi.string()
            .pattern(/^sk_(test|live)_[A-Za-z0-9_]+$/)
            .messages({
                'any.required': 'STRIPE_SECRET_KEY is required when PAYMENT_MODE=stripe',
                'string.pattern.base': 'STRIPE_SECRET_KEY is malformed (expected sk_test_... or sk_live_...)',
            }),
    ),
    STRIPE_PUBLISHABLE_KEY: whenStripeRequired(
        Joi.string()
            .pattern(/^pk_(test|live)_[A-Za-z0-9_]+$/)
            .messages({
                'any.required': 'STRIPE_PUBLISHABLE_KEY is required when PAYMENT_MODE=stripe',
                'string.pattern.base': 'STRIPE_PUBLISHABLE_KEY is malformed (expected pk_test_... or pk_live_...)',
            }),
    ),
    STRIPE_WEBHOOK_SECRET: whenStripeRequired(
        Joi.string()
            .pattern(/^whsec_[A-Za-z0-9_]+$/)
            .messages({
                'any.required': 'STRIPE_WEBHOOK_SECRET is required when PAYMENT_MODE=stripe',
                'string.pattern.base': 'STRIPE_WEBHOOK_SECRET is malformed (expected whsec_...)',
            }),
    ),
    STRIPE_CURRENCY: Joi.string().default('EGP'),
    STRIPE_MIN_CHARGE_PIASTERS: Joi.number().integer().min(1).default(2000),
    STRIPE_REQUEST_TIMEOUT_MS: Joi.number().integer().min(500).max(30000).default(4000),
});