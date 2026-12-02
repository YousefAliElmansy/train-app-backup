import { Injectable } from '@nestjs/common';
import Stripe from 'stripe';
import { StripeCircuitBreakerHelper } from './stripe-circuit-breaker.helper';
import { StripeConfigValidator } from '../validation/stripe-config.validator';

export interface StripeCardSnapshot {
    paymentMethodId: string;
    customerId: string | null;
    fingerprint: string | null;
    brand: string;
    last4: string;
    expMonth: number;
    expYear: number;
    cardholderName: string | null;
}

export interface SetupIntentInspection {
    id: string;
    status: string;
    customerId: string | null;
    paymentMethodId: string | null;
}

@Injectable()
export class StripeCardsAdapter {
    private readonly stripe: Stripe;

    constructor(
        private readonly configValidator: StripeConfigValidator,
        private readonly circuitBreaker: StripeCircuitBreakerHelper,
    ) {
        const secretKey = this.configValidator.getSecretKey();
        this.stripe = new Stripe(secretKey);
    }

    async createCustomerForTraveller(travellerId: string): Promise<string> {
        const idempotencyKey = `enr:stripe-customer:traveller:${travellerId}`;

        return this.circuitBreaker.execute(
            'customers.create',
            async () => {
                const customer = await this.stripe.customers.create(
                    {
                        metadata: {
                            traveller_id: travellerId,
                            service: 'payment',
                        },
                    },
                    { idempotencyKey },
                );
                return customer.id;
            },
        );
    }

    async createSetupIntent(params: {
        stripeCustomerId: string;
        travellerId: string;
        idempotencyKey?: string;
    }): Promise<{ setupIntentId: string; clientSecret: string | null }> {
        return this.circuitBreaker.execute(
            'setupIntents.create',
            async () => {
                const intent = await this.stripe.setupIntents.create(
                    {
                        customer: params.stripeCustomerId,
                        automatic_payment_methods: {
                            enabled: true,
                        },
                        usage: 'off_session',
                        metadata: {
                            traveller_id: params.travellerId,
                        },
                    },
                    params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : undefined,
                );

                return {
                    setupIntentId: intent.id,
                    clientSecret: intent.client_secret,
                };
            },
        );
    }

    async retrieveSetupIntent(setupIntentId: string): Promise<SetupIntentInspection> {
        return this.circuitBreaker.execute(
            'setupIntents.retrieve',
            async () => {
                const intent = await this.stripe.setupIntents.retrieve(setupIntentId);
                const customerId =
                    typeof intent.customer === 'string'
                        ? intent.customer
                        : intent.customer?.id ?? null;
                const paymentMethodId =
                    typeof intent.payment_method === 'string'
                        ? intent.payment_method
                        : intent.payment_method?.id ?? null;

                return {
                    id: intent.id,
                    status: intent.status,
                    customerId,
                    paymentMethodId,
                };
            },
        );
    }

    async retrieveCardPaymentMethod(paymentMethodId: string): Promise<StripeCardSnapshot | null> {
        return this.circuitBreaker.execute(
            'paymentMethods.retrieve',
            async () => {
                const pm = await this.stripe.paymentMethods.retrieve(paymentMethodId);
                if (pm.type !== 'card' || !pm.card) {
                    return null;
                }

                const customerId =
                    typeof pm.customer === 'string'
                        ? pm.customer
                        : pm.customer?.id ?? null;

                return {
                    paymentMethodId: pm.id,
                    customerId,
                    fingerprint: pm.card.fingerprint ?? null,
                    brand: pm.card.brand ?? 'unknown',
                    last4: pm.card.last4 ?? '0000',
                    expMonth: pm.card.exp_month,
                    expYear: pm.card.exp_year,
                    cardholderName: pm.billing_details?.name?.trim() || null,
                };
            },
        );
    }

    async detachPaymentMethod(paymentMethodId: string): Promise<void> {
        await this.circuitBreaker.execute(
            'paymentMethods.detach',
            async () => {
                await this.stripe.paymentMethods.detach(paymentMethodId);
            },
        );
    }
}