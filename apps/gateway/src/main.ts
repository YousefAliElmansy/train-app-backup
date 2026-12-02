import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import * as express from 'express';
import { GrpcExceptionFilter } from './common/filters/grpc-exception.filter';
import { createApiValidationPipe } from './common/utils/validation.pipe';
import { EnvelopeInterceptor } from './common/interceptors/envelope.interceptor';
import { GatewayModule } from './gateway.module';

async function bootstrap() {
  const app = await NestFactory.create(GatewayModule, {
    bodyParser: false,
  });

  const rawBodySaver = (
    req: express.Request & { rawBody?: Buffer },
    _res: express.Response,
    buf: Buffer,
  ) => {
    if (buf && buf.length) {
      req.rawBody = Buffer.from(buf);
    }
  };

  app.use(express.json({ verify: rawBodySaver }));
  app.use(express.urlencoded({ extended: true, verify: rawBodySaver }));

  app.setGlobalPrefix('api');

  app.useGlobalPipes(createApiValidationPipe());
  app.useGlobalFilters(new GrpcExceptionFilter());
  app.useGlobalInterceptors(new EnvelopeInterceptor());

  const configService = app.get(ConfigService);
  const port = configService.get<number>('gateway.port', 3000);

  await app.listen(port);
  console.log(`Gateway is running on: http://localhost:${port}/api`);
}
void bootstrap();