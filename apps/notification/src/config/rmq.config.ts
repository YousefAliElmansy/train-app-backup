import { registerAs } from '@nestjs/config';
import { RmqOptions, Transport } from '@nestjs/microservices';

export interface RmqConfig {
    url: string;
    queue: string;
    exchange: string;
    prefetchCount: number;
}

export default registerAs(
    'rmq',
    (): RmqConfig => ({
        url: process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672',
        queue: process.env.RABBITMQ_NOTIFICATION_QUEUE || 'notification_events_queue',
        exchange: process.env.RABBITMQ_EVENTS_EXCHANGE || 'enr.events',
        prefetchCount: parseInt(process.env.RABBITMQ_PREFETCH_COUNT || '10', 10),
    }),
);

export const getRmqOptions = (config: RmqConfig): RmqOptions => ({
    transport: Transport.RMQ,
    options: {
        urls: [config.url],
        queue: config.queue,
        noAck: false,
        prefetchCount: config.prefetchCount,
        queueOptions: {
            durable: true,
        },
    },
});