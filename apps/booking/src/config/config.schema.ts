import * as Joi from 'joi';

export const configValidationSchema = Joi.object({
    NODE_ENV: Joi.string().valid('development', 'production', 'test').default('development'),
    BOOKING_PORT: Joi.number().default(50054),
    DB_HOST: Joi.string().required(),
    DB_PORT: Joi.number().default(5432),
    DB_USER: Joi.string().required(),
    DB_PASS: Joi.string().required(),
    DB_NAME: Joi.string().default('booking_db'),
    IDENTITY_GRPC_URL: Joi.string().default('identity:50051'),
    CATALOG_GRPC_URL: Joi.string().default('catalog:50052'),
    INVENTORY_GRPC_URL: Joi.string().default('inventory:50053'),
    PAYMENT_GRPC_URL: Joi.string().default('payment:50055'),
    RABBITMQ_URL: Joi.string().default('amqp://guest:guest@rabbitmq:5672'),
    ENCRYPTION_KEY: Joi.string().min(32).required(),
    NATIONAL_ID_HMAC_SECRET: Joi.string().min(16).required(),
    TICKET_QR_SECRET: Joi.string().min(16).required(),

});