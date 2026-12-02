import { registerAs } from '@nestjs/config';

export const bookingConfig = registerAs('booking', () => ({
    port: parseInt(process.env.BOOKING_PORT ?? '50054', 10),
    database: {
        host: process.env.DB_HOST ?? 'localhost',
        port: parseInt(process.env.DB_PORT ?? '5432', 10),
        username: process.env.DB_USER ?? 'postgres',
        password: process.env.DB_PASS ?? 'postgres',
        name: process.env.DB_NAME ?? 'booking_db',
    },
    grpc: {
        identityUrl: process.env.IDENTITY_GRPC_URL ?? 'identity:50051',
        catalogUrl: process.env.CATALOG_GRPC_URL ?? 'catalog:50052',
        inventoryUrl: process.env.INVENTORY_GRPC_URL ?? 'inventory:50053',
        paymentUrl: process.env.PAYMENT_GRPC_URL ?? 'payment:50055',
    },
    rabbitmq: {
        url: process.env.RABBITMQ_URL ?? 'amqp://guest:guest@rabbitmq:5672',
    },
    security: {
        encryptionKey: process.env.ENCRYPTION_KEY ?? '',
        hmacSecret: process.env.NATIONAL_ID_HMAC_SECRET ?? 'dev-booking-hmac-secret',
    },
    tickets: {
        qrSecret:
            process.env.TICKET_QR_SECRET ??
            process.env.NATIONAL_ID_HMAC_SECRET ??
            'dev-ticket-qr-secret',
    },
}));