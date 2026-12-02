import { registerAs } from '@nestjs/config';

export const inventoryConfig = registerAs('inventory', () => ({
    env: process.env.NODE_ENV ?? 'development',
    port: Number(process.env.INVENTORY_PORT) || 50053,
    database: {
        host: process.env.DB_HOST ?? 'localhost',
        port: Number(process.env.DB_PORT) || 5432,
        username: process.env.DB_USER ?? 'postgres',
        password: process.env.DB_PASS ?? 'postgres',
        name: process.env.DB_NAME ?? 'inventory_db',
    },
    redis: {
        host: process.env.REDIS_HOST ?? 'localhost',
        port: Number(process.env.REDIS_PORT) || 6379,
        password: process.env.REDIS_PASSWORD || undefined,
    },
    rabbitmq: {
        url: process.env.RABBITMQ_URL ?? 'amqp://guest:guest@localhost:5672',
    },
    grpc: {
        catalogUrl: process.env.CATALOG_GRPC_URL ?? 'localhost:50052',
    },
    security: {
        nationalIdHmacSecret:
            process.env.NATIONAL_ID_HMAC_SECRET ?? 'dev-national-id-hmac-secret-change-in-prod',
    },
}));