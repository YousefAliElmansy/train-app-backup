import { DataSource, DataSourceOptions } from 'typeorm';
import * as dotenv from 'dotenv';
import { Payment } from '../modules/payments/entities/payment.entity';
import { StripeWebhookEvent } from '../modules/payments/entities/stripe-webhook-event.entity';
import { migrations } from './migrations';
import { OutboxEvent } from 'libs/outbox/src';
import { ProcessedEvent } from 'libs/inbox/src';
import { SavedCard } from '../modules/payments/entities/saved-card.entity';
import { StripeCustomer } from '../modules/payments/entities/stripe-customer.entity';
import { RefundAuditLog } from '../modules/payments/entities/refund-audit-log.entity';
import { Refund } from '../modules/payments/entities/refund.entity';

dotenv.config();

export const dataSourceOptions: DataSourceOptions = {
    type: 'postgres',
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432', 10),
    username: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASS || 'postgres',
    database: process.env.PAYMENT_DB_NAME || process.env.DB_NAME || 'payment_db',
    entities: [
        Payment,
        StripeWebhookEvent,
        OutboxEvent,
        ProcessedEvent,
        SavedCard,
        StripeCustomer,
        RefundAuditLog,
        Refund,
    ],
    migrations: migrations,
    synchronize: false,
};

const dataSource = new DataSource(dataSourceOptions);
export default dataSource;