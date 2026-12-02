import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { ConfigService } from '@nestjs/config';
import { join } from 'path';
import { AppModule } from './app.module';
import { GlobalRpcExceptionFilter } from './common/filters/rpc-exception.filter';

async function bootstrap() {
    const app = await NestFactory.create(AppModule, { rawBody: true });
    const config = app.get(ConfigService);
    const grpcPort = config.get<number>('payment.port', 50055);
    const httpPort = Number(
        config.get<number>('payment.httpPort') ??
        process.env.PAYMENT_HTTP_PORT ??
        50056,
    );
    const mode = config.get<string>('payment.mode', 'test-double');

    app.connectMicroservice<MicroserviceOptions>({
        transport: Transport.GRPC,
        options: {
            package: 'payment',
            protoPath: join(process.cwd(), 'libs/contracts/src/proto/payment.proto'),
            url: `0.0.0.0:${grpcPort}`,
            loader: {
                keepCase: true,
            },
        },
    });

    app.useGlobalFilters(new GlobalRpcExceptionFilter());
    await app.listen(httpPort, '0.0.0.0');
    await app.startAllMicroservices();
    console.log(
        `Payment service (mode=${mode}) is running on gRPC:${grpcPort} and HTTP:${httpPort}`,
    );
}
void bootstrap();