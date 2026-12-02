import { registerAs } from '@nestjs/config';

export const notificationConfig = registerAs('notification', () => ({
    env: process.env.NODE_ENV ?? 'development',
    port: Number(process.env.NOTIFICATION_PORT) || 50056,
    database: {
        host: process.env.DB_HOST ?? 'localhost',
        port: Number(process.env.DB_PORT) || 5432,
        username: process.env.DB_USER ?? 'postgres',
        password: process.env.DB_PASS ?? 'postgres',
        name: process.env.DB_NAME ?? 'notification_db',
    },
    rabbitmq: {
        url: process.env.RABBITMQ_URL ?? 'amqp://guest:guest@localhost:5672',
    },
    mail: {
        host: process.env.MAIL_HOST ?? 'sandbox.smtp.mailtrap.io',
        port: Number(process.env.MAIL_PORT) || 2525,
        user: process.env.MAIL_USER || undefined,
        pass: process.env.MAIL_PASS || undefined,
        from: process.env.MAIL_FROM ?? '"ENR Booking" <no-reply@enr.local>',
    },
}));