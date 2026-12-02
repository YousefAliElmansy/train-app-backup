import { Module, NestModule, MiddlewareConsumer } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import gatewayConfig from './config/config';
import { configValidationSchema } from './config/config.schema';
import { AuthModule } from './modules/auth/auth.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { ContextMiddleware } from './common/utils/context.middleware';
import { JwtAuthModule } from 'libs/auth/src';
import { HoldsModule } from './modules/holds/holds.module';
import { BookingsModule } from './modules/bookings/bookings.module';
import { WebhooksModule } from './modules/webhooks/webhooks.module';
import { PaymentsModule } from './modules/payments/payments.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [gatewayConfig],
      validationSchema: configValidationSchema,
    }),
    JwtAuthModule,
    AuthModule,
    CatalogModule,
    HoldsModule,
    BookingsModule,
    WebhooksModule,
    PaymentsModule,
  ],
})
export class GatewayModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(ContextMiddleware).forRoutes('*');
  }
}