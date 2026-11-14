import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { AppModule } from './app.module';

class RabbitMQCustomDeserializer {
    deserialize(value: any) {
        if (value && typeof value === 'object' && 'pattern' in value) return value;
        const data = typeof value === 'string' ? JSON.parse(value) : value;
        return { pattern: data?.eventType, data };
    }
}

async function bootstrap() {
    const app = await NestFactory.createMicroservice<MicroserviceOptions>(AppModule, {
        transport: Transport.RMQ,
        options: {
            urls: ['amqp://guest:guest@rabbitmq:5672'],
            queue: 'notification_events_queue',
            queueOptions: {
                durable: true,
            },
            noAck: false,
            deserializer: new RabbitMQCustomDeserializer(),
        },
    });

    await app.listen();
    console.log('Notification Service is running...');
}
bootstrap();