import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { GrpcExceptionFilter } from './common/filters/grpc-exception.filter';
import { createApiValidationPipe } from './common/utils/validation.pipe';
import { EnvelopeInterceptor } from './common/interceptors/envelope.interceptor';
import { GatewayModule } from './gateway.module';

async function bootstrap() {
  const app = await NestFactory.create(GatewayModule);

  app.setGlobalPrefix('api');

  app.useGlobalPipes(createApiValidationPipe());
  app.useGlobalFilters(new GrpcExceptionFilter());
  app.useGlobalInterceptors(new EnvelopeInterceptor());

  const configService = app.get(ConfigService);
  const port = configService.get<number>('gateway.port', 3000);

  await app.listen(port);
  console.log(`Gateway is running on: http://localhost:${port}/api`);
}
bootstrap();
