import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { StripeWebhookEvent } from '../modules/payments/entities/stripe-webhook-event.entity';
import { migrations } from './migrations';
import { OutboxEvent } from 'libs/outbox/src';
import { ProcessedEvent } from 'libs/inbox/src';
import { Payment } from '../modules/payments/entities/payment.entity';
import { StripeCustomer } from '../modules/payments/entities/stripe-customer.entity';
import { SavedCard } from '../modules/payments/entities/saved-card.entity';
import { RefundAuditLog } from '../modules/payments/entities/refund-audit-log.entity';
import { Refund } from '../modules/payments/entities/refund.entity';

@Module({
    imports: [
        TypeOrmModule.forRootAsync({
            inject: [ConfigService],
            useFactory: (config: ConfigService) => ({
                type: 'postgres',
                host: config.get<string>('payment.database.host'),
                port: config.get<number>('payment.database.port'),
                username: config.get<string>('payment.database.username'),
                password: config.get<string>('payment.database.password'),
                database: config.get<string>('payment.database.name'),
                entities: [
                    StripeWebhookEvent,
                    OutboxEvent,
                    ProcessedEvent,
                    Payment,
                    SavedCard,
                    StripeCustomer,
                    RefundAuditLog,
                    Refund,
                ],
                migrations: migrations,
                synchronize: false,
                migrationsRun: true,
                extra: {
                    max: 50,
                    min: 5,
                    idleTimeoutMillis: 30000,
                    connectionTimeoutMillis: 5000,
                    statement_timeout: 5000,
                },
            }),
        }),
    ],
})
export class DatabaseModule { }