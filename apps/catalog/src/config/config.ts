import { registerAs } from '@nestjs/config';

export const catalogConfig = registerAs('catalog', () => ({
    env: process.env.NODE_ENV ?? 'development',
    port: Number(process.env.CATALOG_PORT) || 50052,
    database: {
        host: process.env.DB_HOST ?? 'localhost',
        port: Number(process.env.DB_PORT) || 5432,
        username: process.env.DB_USER ?? 'postgres',
        password: process.env.DB_PASS ?? 'postgres',
        name: process.env.DB_NAME ?? 'catalog_db',
    },
    redis: {
        host: process.env.REDIS_HOST ?? 'localhost',
        port: Number(process.env.REDIS_PORT) || 6379,
        password: process.env.REDIS_PASSWORD || undefined,
    },
}));