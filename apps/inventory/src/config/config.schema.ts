import Joi from 'joi';

export const configValidationSchema = Joi.object({
    NODE_ENV: Joi.string()
        .valid('development', 'production', 'test')
        .default('development'),
    INVENTORY_PORT: Joi.number().default(50053),
    DB_HOST: Joi.string().default('localhost'),
    DB_PORT: Joi.number().default(5432),
    DB_USER: Joi.string().default('postgres'),
    DB_PASS: Joi.string().default('postgres'),
    DB_NAME: Joi.string().default('inventory_db'),
    REDIS_HOST: Joi.string().default('localhost'),
    REDIS_PORT: Joi.number().default(6379),
    REDIS_PASSWORD: Joi.string().allow('').optional(),
    RABBITMQ_URL: Joi.string().default('amqp://guest:guest@localhost:5672'),
    CATALOG_GRPC_URL: Joi.string().default('localhost:50052'),
    NATIONAL_ID_HMAC_SECRET: Joi.string()
        .min(16)
        .default('dev-national-id-hmac-secret-change-in-prod'),
});