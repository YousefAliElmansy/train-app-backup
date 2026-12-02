import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { paymentConfig } from './config/config';
import { configValidationSchema } from './config/config.schema';
import { PaymentsModule } from './modules/payments/payments.module';
import { OutboxModule } from 'libs/outbox/src';
import { DatabaseModule } from './database/database.module';

@Module({
    imports: [
        ConfigModule.forRoot({
            isGlobal: true,
            load: [paymentConfig],
            validationSchema: configValidationSchema,
        }),
        PaymentsModule,
        DatabaseModule,
        OutboxModule
    ],
})
export class AppModule { }