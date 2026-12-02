import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport, IncomingEvent } from '@nestjs/microservices';
import { ConfigService } from '@nestjs/config';
import { join } from 'path';
import { AppModule } from './app.module';
import { GlobalRpcExceptionFilter } from './common/filters/rpc-exception.filter';

async function bootstrap() {
    const app = await NestFactory.create(AppModule);
    const config = app.get(ConfigService);

    const grpcPort = config.get<number>('inventory.port', 50053);
    const rmqUrl = config.get<string>('inventory.rabbitmq.url')!;

    // 1. gRPC Server (InventoryService)
    app.connectMicroservice<MicroserviceOptions>({
        transport: Transport.GRPC,
        options: {
            package: 'inventory',
            protoPath: join(process.cwd(), 'libs/contracts/src/proto/inventory.proto'),
            url: `0.0.0.0:${grpcPort}`,
            loader: {
                keepCase: true,
            },
        },
    });

    // 2. RabbitMQ Consumer (supports both Debezium raw JSON & NestJS ClientProxy envelopes)
    app.connectMicroservice<MicroserviceOptions>({
        transport: Transport.RMQ,
        options: {
            urls: [rmqUrl],
            queue: 'inventory_events_queue',
            noAck: false,
            prefetchCount: 10,
            queueOptions: {
                durable: true,
                arguments: {
                    'x-dead-letter-exchange': 'enr.events.dlx',
                    'x-dead-letter-routing-key': 'inventory_events_queue.dead',
                },
            },
            deserializer: {
                deserialize(value: any, options?: Record<string, any>): IncomingEvent {
                    // If already a NestJS envelope { pattern, data }
                    if (value && typeof value === 'object' && 'pattern' in value && 'data' in value) {
                        return value as IncomingEvent;
                    }
                    // Otherwise, it's a raw Debezium CDC event; extract pattern from routingKey or eventType
                    const pattern =
                        options?.routingKey ||
                        value?.eventType ||
                        value?.event_type ||
                        'catalog.schedule.published';

                    return {
                        pattern,
                        data: value,
                    };
                },
            },
        },
    });

    app.useGlobalFilters(new GlobalRpcExceptionFilter());
    await app.startAllMicroservices();
    await app.init();
    console.log(`Inventory gRPC service is running on port ${grpcPort}`);
}
void bootstrap();