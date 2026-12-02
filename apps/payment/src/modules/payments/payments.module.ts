import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import Stripe from 'stripe';
import { OutboxModule } from 'libs/outbox/src';
import { Payment } from './entities/payment.entity';
import { Refund } from './entities/refund.entity';
import { RefundAuditLog } from './entities/refund-audit-log.entity';
import { StripeWebhookEvent } from './entities/stripe-webhook-event.entity';
import { StripeCustomer } from './entities/stripe-customer.entity';
import { SavedCard } from './entities/saved-card.entity';
import { PAYMENT_PROVIDER } from './providers/payment-provider.interface';
import { StripePaymentProvider } from './providers/stripe-payment.provider';
import { TestDoublePaymentProvider } from './providers/test-double-payment.provider';
import { PaymentLifecycleService } from './services/payment-lifecycle.service';
import { PaymentOutboxPublisher } from './services/payment-outbox.publisher';
import { PaymentsService } from './services/payments.service';
import { SavedCardsService } from './services/saved-cards.service';
import { PaymentTestDoubleService } from './services/payment-test-double.service';
import { StripeWebhookService, STRIPE_CLIENT } from './services/stripe-webhook.service';
import { PaymentOutboxProcessor } from './services/payment-outbox.processor';
import { TicketCancelledRefundConsumer } from './services/ticket-cancelled-refund.consumer';
import { PaymentsController } from './payments.controller';
import { SavedCardsController } from './saved-cards.controller';
import { SavedCardPolicyHelper } from './helpers/saved-card-policy.helper';
import { GetOrCreateStripeCustomerHelper } from './helpers/get-or-create-stripe-customer.helper';
import { StripeCardsAdapter } from './helpers/stripe-cards.adapter';
import { StripeCircuitBreakerHelper } from './helpers/stripe-circuit-breaker.helper';
import { StripeConfigValidator } from './validation/stripe-config.validator';
import { ListSavedCardsUseCase } from './use-cases/list-saved-cards.use-case';
import { StartCardSetupUseCase } from './use-cases/start-card-setup.use-case';
import { DeleteSavedCardUseCase } from './use-cases/delete-saved-card.use-case';
import { ConfirmSavedCardUseCase } from './use-cases/confirm-saved-card.use-case';
import { CreateRefundUseCase } from './use-cases/create-refund.use-case';
import { RetryFailedRefundUseCase } from './use-cases/retry-failed-refund.use-case';
import { CancelPaymentHandler } from './handlers/cancel-payment.handler';

@Module({
    imports: [
        TypeOrmModule.forFeature([
            Payment,
            Refund,
            RefundAuditLog,
            StripeWebhookEvent,
            SavedCard,
            StripeCustomer,
        ]),
        OutboxModule,
    ],
    controllers: [
        PaymentsController,
        SavedCardsController,
    ],
    providers: [
        StripeConfigValidator,
        StripeCircuitBreakerHelper,
        StripeCardsAdapter,
        SavedCardPolicyHelper,
        GetOrCreateStripeCustomerHelper,
        ListSavedCardsUseCase,
        StartCardSetupUseCase,
        DeleteSavedCardUseCase,
        ConfirmSavedCardUseCase,
        CreateRefundUseCase,
        RetryFailedRefundUseCase,
        SavedCardsService,
        PaymentTestDoubleService,
        StripePaymentProvider,
        TestDoublePaymentProvider,
        PaymentOutboxPublisher,
        PaymentLifecycleService,
        PaymentsService,
        StripeWebhookService,
        PaymentOutboxProcessor,
        TicketCancelledRefundConsumer,
        CancelPaymentHandler,
        {
            provide: STRIPE_CLIENT,
            inject: [ConfigService],
            useFactory: (configService: ConfigService) => {
                const secretKey = configService.get<string>('payment.stripe.secretKey', '');
                if (!secretKey) {
                    return null;
                }
                const timeout = configService.get<number>('payment.stripe.requestTimeoutMs', 4000);
                return new Stripe(secretKey, { timeout });
            },
        },
        {
            provide: PAYMENT_PROVIDER,
            inject: [ConfigService, StripePaymentProvider, TestDoublePaymentProvider],
            useFactory: (
                configService: ConfigService,
                stripeProvider: StripePaymentProvider,
                testDoubleProvider: TestDoublePaymentProvider,
            ) => {
                const mode = configService.get<string>('payment.mode', 'test-double').toLowerCase();
                const secretKey = configService.get<string>('payment.stripe.secretKey', '');
                if (mode === 'stripe' && secretKey) {
                    return stripeProvider;
                }
                return testDoubleProvider;
            },
        },
    ],
    exports: [
        PaymentsService,
        SavedCardsService,
        PaymentLifecycleService,
        PaymentOutboxPublisher,
        PaymentTestDoubleService,
        StripeWebhookService,
        PaymentOutboxProcessor,
        CreateRefundUseCase,
        RetryFailedRefundUseCase,
    ],
})
export class PaymentsModule { }