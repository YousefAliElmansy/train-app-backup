// import { NestFactory } from '@nestjs/core';
// import { MicroserviceOptions, Transport } from '@nestjs/microservices';
// import { AppModule } from './app.module';

// class RabbitMQCustomDeserializer {
//     deserialize(value: any) {
//         if (value && typeof value === 'object' && 'pattern' in value) return value;
//         const data = typeof value === 'string' ? JSON.parse(value) : value;
//         return { pattern: data?.eventType, data };
//     }
// }

// async function bootstrap() {
//     const app = await NestFactory.createMicroservice<MicroserviceOptions>(AppModule, {
//         transport: Transport.RMQ,
//         options: {
//             urls: ['amqp://guest:guest@rabbitmq:5672'],
//             queue: 'notification_events_queue',
//             queueOptions: {
//                 durable: true,
//             },
//             noAck: false,
//             deserializer: new RabbitMQCustomDeserializer(),
//         },
//     });

//     await app.listen();
//     console.log('Notification Service is running...');
// }
// bootstrap();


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
            urls: [process.env.RABBITMQ_URL ?? 'amqp://guest:guest@rabbitmq:5672'],
            queue: process.env.RABBITMQ_NOTIFICATION_QUEUE ?? 'notification_events_queue',
            queueOptions: {
                durable: true,
                arguments: {
                    'x-dead-letter-exchange': 'enr.events.dlx',
                    'x-dead-letter-routing-key': 'notification_events_queue.dead',
                },
            },
            noAck: false,
            prefetchCount: 10,
            deserializer: new RabbitMQCustomDeserializer(),
        },
    });

    await app.listen();
    console.log('Notification Service is running...');
}
bootstrap();