import { registerAs } from '@nestjs/config';

export const paymentConfig = registerAs('payment', () => ({
    port: parseInt(process.env.PAYMENT_PORT ?? '50055', 10),
    mode: process.env.PAYMENT_MODE ?? 'test-double',
    database: {
        host: process.env.DB_HOST ?? 'localhost',
        port: parseInt(process.env.DB_PORT ?? '5432', 10),
        username: process.env.DB_USER ?? 'postgres',
        password: process.env.DB_PASS ?? 'postgres',
        name: process.env.DB_NAME ?? 'payment_db',
    },
    grpc: {
        inventoryUrl: process.env.INVENTORY_GRPC_URL ?? 'inventory:50053',
    },
    rabbitmq: {
        url: process.env.RABBITMQ_URL ?? 'amqp://guest:guest@rabbitmq:5672',
    },
    stripe: {
        secretKey: process.env.STRIPE_SECRET_KEY ?? '',
        publishableKey: process.env.STRIPE_PUBLISHABLE_KEY ?? '',
        webhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? '',
        currency: (process.env.STRIPE_CURRENCY ?? 'EGP').toUpperCase(),
        minChargePiasters: parseInt(process.env.STRIPE_MIN_CHARGE_PIASTERS ?? '2000', 10),
        requestTimeoutMs: parseInt(process.env.STRIPE_REQUEST_TIMEOUT_MS ?? '4000', 10),
    },
}));