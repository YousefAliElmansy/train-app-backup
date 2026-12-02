import * as Joi from 'joi';

export const configValidationSchema = Joi.object({
    NODE_ENV: Joi.string()
        .valid('development', 'production', 'test')
        .default('development'),
    NOTIFICATION_PORT: Joi.number().default(50056),
    DB_HOST: Joi.string().default('localhost'),
    DB_PORT: Joi.number().default(5432),
    DB_USER: Joi.string().default('postgres'),
    DB_PASS: Joi.string().default('postgres'),
    DB_NAME: Joi.string().default('notification_db'),
    RABBITMQ_URL: Joi.string().default('amqp://guest:guest@localhost:5672'),
    MAIL_HOST: Joi.string().default('sandbox.smtp.mailtrap.io'),
    MAIL_PORT: Joi.number().default(2525),
    MAIL_USER: Joi.string().allow('').optional(),
    MAIL_PASS: Joi.string().allow('').optional(),
    MAIL_FROM: Joi.string().default('"ENR Booking" <no-reply@enr.local>'),
});