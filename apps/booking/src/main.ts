import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { ConfigService } from '@nestjs/config';
import { join } from 'path';
import { AppModule } from './app.module';
import { GlobalRpcExceptionFilter } from './common/filters/rpc-exception.filter';

async function bootstrap() {
    const app = await NestFactory.create(AppModule);
    const config = app.get(ConfigService);
    const grpcPort = config.get<number>('booking.port', 50054);

    app.connectMicroservice<MicroserviceOptions>({
        transport: Transport.GRPC,
        options: {
            package: 'booking',
            protoPath: join(process.cwd(), 'libs/contracts/src/proto/booking.proto'),
            url: `0.0.0.0:${grpcPort}`,
            loader: {
                keepCase: true,
            },
        },
    });

    app.useGlobalFilters(new GlobalRpcExceptionFilter());
    await app.startAllMicroservices();
    await app.init();
    console.log(`Booking gRPC service is running on port ${grpcPort}`);
}
void bootstrap();