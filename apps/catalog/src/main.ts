import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { join } from 'path';
import { AppModule } from './app.module';

async function bootstrap() {
    const port = Number(process.env.CATALOG_PORT) || 50052;

    const app = await NestFactory.createMicroservice<MicroserviceOptions>(
        AppModule,
        {
            transport: Transport.GRPC,
            options: {
                package: 'catalog',
                protoPath: join(process.cwd(), 'libs/contracts/src/proto/catalog.proto'),
                url: `0.0.0.0:${port}`,
                loader: {
                    keepCase: true,
                    arrays: true,
                },
            },
        },
    );

    await app.listen();
    console.log(`Catalog gRPC service is running on port: ${port}`);
}
bootstrap();