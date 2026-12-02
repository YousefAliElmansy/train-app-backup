import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RpcException } from '@nestjs/microservices';
import Stripe from 'stripe';
import { STRIPE_CLIENT } from '../services/stripe-webhook.service';
import {
    CancelPaymentIntentInput,
    CancelPaymentIntentResult,
    CreatePaymentIntentInput,
    CreatePaymentIntentResult,
    CreateRefundInput,
    CreateRefundResult,
    PaymentProvider,
} from './payment-provider.interface';
import { ErrorCode } from '@app/common';

@Injectable()
export class StripePaymentProvider implements PaymentProvider {
    readonly name = 'stripe' as const;
    private readonly logger = new Logger(StripePaymentProvider.name);
    private readonly minChargePiasters: number;
    private readonly defaultCurrency: string;

    constructor(
        @Inject(STRIPE_CLIENT) private readonly stripe: Stripe | null,
        private readonly configService: ConfigService,
    ) {
        this.minChargePiasters = this.configService.get<number>('payment.stripe.minChargePiasters', 2000);
        this.defaultCurrency = this.configService.get<string>('payment.stripe.currency', 'EGP').toLowerCase();
    }

    async createPaymentIntent(input: CreatePaymentIntentInput): Promise<CreatePaymentIntentResult> {
        if (!this.stripe) {
            throw new RpcException({
                code: ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE,
                message: 'Payment temporarily unavailable',
            });
        }

        if (!Number.isInteger(input.amountPiasters) || input.amountPiasters < this.minChargePiasters) {
            throw new RpcException({
                code: ErrorCode.VALIDATION_FAILED,
                message: 'AMOUNT_BELOW_MINIMUM_CHARGE',
            });
        }

        const currency = (input.currency || this.defaultCurrency).toLowerCase();
        const useSavedCard = Boolean(input.stripeCustomerId && input.stripePaymentMethodId);

        try {
            let intent: Stripe.PaymentIntent;

            if (input.existingPaymentIntentId) {
                intent = await this.stripe.paymentIntents.update(input.existingPaymentIntentId, {
                    ...(input.stripeCustomerId ? { customer: input.stripeCustomerId } : {}),
                    ...(input.stripePaymentMethodId ? { payment_method: input.stripePaymentMethodId } : {}),
                    metadata: {
                        paymentId: input.paymentId,
                        bookingId: input.bookingId,
                        bookingReference: input.bookingReference,
                        travellerId: input.travellerId,
                        savedCardId: input.savedCardId ?? '',
                        correlationId: input.correlationId ?? input.bookingId,
                    },
                });

                if (input.stripePaymentMethodId && intent.status !== 'succeeded' && intent.status !== 'canceled') {
                    intent = await this.stripe.paymentIntents.confirm(intent.id, {
                        payment_method: input.stripePaymentMethodId,
                        ...(useSavedCard ? { off_session: true } : {}),
                    });
                }
            } else {
                intent = await this.stripe.paymentIntents.create(
                    {
                        amount: input.amountPiasters,
                        currency,
                        ...(useSavedCard
                            ? {
                                customer: input.stripeCustomerId!,
                                payment_method: input.stripePaymentMethodId!,
                                payment_method_types: ['card'],
                                confirm: true,
                                off_session: true,
                            }
                            : {
                                automatic_payment_methods: { enabled: true },
                            }),
                        metadata: {
                            paymentId: input.paymentId,
                            bookingId: input.bookingId,
                            bookingReference: input.bookingReference,
                            travellerId: input.travellerId,
                            savedCardId: input.savedCardId ?? '',
                            correlationId: input.correlationId ?? input.bookingId,
                        },
                    },
                    {
                        idempotencyKey: input.idempotencyKey,
                    },
                );
            }

            const requiresAction = intent.status === 'requires_action';

            return {
                provider: 'stripe',
                providerIntentId: intent.id,
                clientSecret: intent.client_secret ?? null,
                checkoutUrl: intent.client_secret
                    ? `stripe://payment-intent/${intent.id}?client_secret=${intent.client_secret}`
                    : `stripe://payment-intent/${intent.id}`,
                status: this.mapStripeStatusToProto(intent.status),
                requiresAction,
                declineCode: null,
            };
        } catch (err) {
            const errMessage = err instanceof Error ? err.message : String(err);
            this.logger.warn(
                `Failed Stripe PaymentIntent operation for booking ${input.bookingId}: ${errMessage}`,
            );

            if (err instanceof Stripe.errors.StripeCardError) {
                const declineCode = this.categorizeCardError(err);
                return {
                    provider: 'stripe',
                    providerIntentId: err.payment_intent?.id ?? input.existingPaymentIntentId ?? '',
                    clientSecret: err.payment_intent?.client_secret ?? null,
                    checkoutUrl: '',
                    status: 'FAILED',
                    requiresAction: false,
                    declineCode,
                };
            }

            throw new RpcException({
                code: ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE,
                message: 'PAYMENT_TEMPORARILY_UNAVAILABLE',
            });
        }
    }

    private categorizeCardError(err: Stripe.errors.StripeCardError): string {
        const code = err.decline_code || err.code || '';
        if (code === 'authentication_failed' || code === 'card_not_supported') {
            return 'AUTHENTICATION_FAILED';
        }
        return 'CARD_DECLINED';
    }

    async cancelPaymentIntent(input: CancelPaymentIntentInput): Promise<CancelPaymentIntentResult> {
        if (!this.stripe) {
            throw new RpcException({
                code: ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE,
                message: 'PAYMENT_TEMPORARILY_UNAVAILABLE',
            });
        }

        if (!input.providerIntentId) {
            return { cancelled: true, alreadyCaptured: false };
        }

        try {
            const intent = await this.stripe.paymentIntents.retrieve(input.providerIntentId);
            if (intent.status === 'succeeded') {
                return {
                    cancelled: false,
                    alreadyCaptured: true,
                    capturedAt: new Date(),
                };
            }

            if (intent.status === 'canceled') {
                return { cancelled: true, alreadyCaptured: false };
            }

            await this.stripe.paymentIntents.cancel(input.providerIntentId, {
                cancellation_reason: 'requested_by_customer',
            });

            return { cancelled: true, alreadyCaptured: false };
        } catch {
            this.logger.warn(`Failed to cancel Stripe PaymentIntent ${input.providerIntentId}`);

            throw new RpcException({
                code: ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE,
                message: 'PAYMENT_TEMPORARILY_UNAVAILABLE',
            });
        }
    }

    private mapStripeStatusToProto(
        status: Stripe.PaymentIntent.Status,
    ): 'PENDING' | 'REQUIRES_ACTION' | 'CAPTURED' | 'CANCELLED' {
        if (status === 'succeeded') {
            return 'CAPTURED';
        }
        if (status === 'requires_action') {
            return 'REQUIRES_ACTION';
        }
        if (status === 'canceled') {
            return 'CANCELLED';
        }
        return 'PENDING';
    }

    async createRefund(input: CreateRefundInput): Promise<CreateRefundResult> {
        if (!this.stripe) {
            throw new RpcException({
                code: ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE,
                message: 'PAYMENT_TEMPORARILY_UNAVAILABLE',
            });
        }

        if (!input.providerIntentId) {
            throw new RpcException({
                code: ErrorCode.VALIDATION_FAILED,
                message: 'MISSING_PROVIDER_INTENT_ID',
            });
        }

        try {
            const refund = await this.stripe.refunds.create(
                {
                    payment_intent: input.providerIntentId,
                    amount: input.amountPiasters,
                    reason: input.reason ?? 'requested_by_customer',
                    metadata: {
                        refundId: input.refundId,
                        paymentId: input.paymentId,
                        bookingId: input.bookingId,
                        ticketId: input.ticketId ?? '',
                        ...(input.metadata ?? {}),
                    },
                },
                {
                    idempotencyKey: input.idempotencyKey,
                },
            );

            let status: 'PENDING' | 'REFUNDED' | 'FAILED' = 'PENDING';
            if (refund.status === 'succeeded') {
                status = 'REFUNDED';
            } else if (refund.status === 'failed' || refund.status === 'canceled') {
                status = 'FAILED';
            }

            return {
                provider: 'stripe',
                providerRefundId: refund.id,
                status,
                failureReason: refund.failure_reason ?? null,
            };
        } catch {
            this.logger.warn(`Failed to create Stripe refund for payment ${input.paymentId}`);

            throw new RpcException({
                code: ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE,
                message: 'PAYMENT_TEMPORARILY_UNAVAILABLE',
            });
        }
    }
}