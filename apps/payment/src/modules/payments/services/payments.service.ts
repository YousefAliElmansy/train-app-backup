import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource, Repository } from 'typeorm';

import { PaymentOutboxPublisher } from './payment-outbox.publisher';
import { Payment, PaymentStatus } from '../entities/payment.entity';
import { SavedCard } from '../entities/saved-card.entity';
import { SavedCardPolicyHelper } from '../helpers/saved-card-policy.helper';
import { PAYMENT_PROVIDER, PaymentProvider } from '../providers/payment-provider.interface';
import { CancelPaymentCommand, CancelPaymentHandler } from '../handlers/cancel-payment.handler';
import { mapProtoStatusToEntity, toPaymentProto } from '../helpers/payment-proto.mapper';

export interface InitiatePaymentCommand {
    booking_id: string;
    booking_reference?: string;
    traveller_id?: string;
    idempotency_key: string;
    amount_piasters: number;
    currency?: string;
    expires_at?: string;
    correlation_id?: string;
    saved_card_id?: string;
}

@Injectable()
export class PaymentsService {
    private readonly logger = new Logger(PaymentsService.name);
    private readonly defaultCurrency: string;
    private readonly savedCardPolicy = new SavedCardPolicyHelper();

    constructor(
        @InjectRepository(Payment)
        private readonly paymentRepo: Repository<Payment>,
        @InjectRepository(SavedCard)
        private readonly savedCardRepo: Repository<SavedCard>,
        @Inject(PAYMENT_PROVIDER)
        private readonly provider: PaymentProvider,
        private readonly dataSource: DataSource,
        private readonly outboxPublisher: PaymentOutboxPublisher,
        private readonly cancelPaymentHandler: CancelPaymentHandler,
        private readonly configService: ConfigService,
    ) {
        this.defaultCurrency = this.configService.get<string>('payment.stripe.currency', 'EGP').toUpperCase();
    }

    async initiatePayment(input: InitiatePaymentCommand) {
        this.validateInitiateInput(input);

        const selectedCard = input.saved_card_id?.trim()
            ? await this.resolveAndValidateSavedCard(input.saved_card_id.trim(), input.traveller_id ?? '')
            : null;

        const existingByKey = await this.paymentRepo.findOne({
            where: { idempotency_key: input.idempotency_key },
        });
        if (existingByKey && existingByKey.status === PaymentStatus.CAPTURED) {
            this.logger.log(
                `[Idempotent Hit] Returning captured payment ${existingByKey.id} for key ${input.idempotency_key}`,
            );
            return toPaymentProto(existingByKey);
        }

        let paymentRecord =
            existingByKey ??
            (await this.paymentRepo.findOne({
                where: { booking_id: input.booking_id },
                order: { created_at: 'DESC' },
            }));

        if (
            paymentRecord &&
            (paymentRecord.status === PaymentStatus.CAPTURED ||
                paymentRecord.status === PaymentStatus.REFUNDED)
        ) {
            return toPaymentProto(paymentRecord);
        }

        const currency = (input.currency || this.defaultCurrency).toUpperCase();
        const existingProviderIntentId = paymentRecord?.provider_intent_id ?? null;

        paymentRecord = await this.upsertPaymentRecord(paymentRecord, input, selectedCard, currency);

        const intentResult = await this.provider.createPaymentIntent({
            paymentId: paymentRecord.id,
            bookingId: input.booking_id,
            bookingReference: input.booking_reference ?? '',
            travellerId: input.traveller_id ?? '',
            idempotencyKey: `pay:${input.booking_id}`,
            amountPiasters: input.amount_piasters,
            currency,
            expiresAt: input.expires_at ?? new Date(Date.now() + 15 * 60 * 1000).toISOString(),
            correlationId: input.correlation_id,
            savedCardId: selectedCard?.id ?? null,
            stripeCustomerId: selectedCard?.stripeCustomerId ?? null,
            stripePaymentMethodId: selectedCard?.stripePaymentMethodId ?? null,
            existingPaymentIntentId: existingProviderIntentId,
        });

        const finalizedPayment = await this.dataSource.transaction(async (manager) => {
            paymentRecord!.provider = intentResult.provider;
            if (intentResult.providerIntentId) {
                paymentRecord!.provider_intent_id = intentResult.providerIntentId;
            }
            paymentRecord!.client_secret = intentResult.clientSecret;
            paymentRecord!.checkout_url = intentResult.checkoutUrl;
            paymentRecord!.status = mapProtoStatusToEntity(intentResult.status);

            if (intentResult.status === 'FAILED') {
                paymentRecord!.failure_reason = intentResult.declineCode ?? 'CARD_DECLINED';
            } else if (intentResult.status === 'CAPTURED') {
                paymentRecord!.captured_at = paymentRecord!.captured_at ?? new Date();
            }

            const updated = await manager.save(Payment, paymentRecord!);

            if (intentResult.status === 'FAILED') {
                await this.outboxPublisher.publish(
                    manager,
                    updated,
                    'payment.failed',
                    'payment.payment.failed',
                    input.correlation_id ?? input.booking_id,
                    updated.id,
                    { reason: updated.failure_reason ?? 'CARD_DECLINED' },
                );
            } else {
                await this.outboxPublisher.publish(
                    manager,
                    updated,
                    'payment.initiated',
                    'payment.payment.initiated',
                    input.correlation_id ?? input.booking_id,
                    updated.id,
                    { requiresAction: intentResult.requiresAction },
                );

                if (intentResult.status === 'CAPTURED') {
                    await this.outboxPublisher.publish(
                        manager,
                        updated,
                        'payment.captured',
                        'payment.payment.captured',
                        input.correlation_id ?? input.booking_id,
                        updated.id,
                        { requiresAction: intentResult.requiresAction },
                    );
                }
            }

            return updated;
        });

        return {
            ...toPaymentProto(finalizedPayment),
            requires_action: intentResult.requiresAction,
            decline_code: intentResult.declineCode ?? '',
        };
    }

    async cancelPayment(input: CancelPaymentCommand) {
        return this.cancelPaymentHandler.execute(input);
    }

    private async upsertPaymentRecord(
        existing: Payment | null,
        input: InitiatePaymentCommand,
        selectedCard: SavedCard | null,
        currency: string,
    ): Promise<Payment> {
        if (!existing) {
            return this.paymentRepo.save(
                this.paymentRepo.create({
                    booking_id: input.booking_id,
                    booking_reference: input.booking_reference ?? null,
                    traveller_id: input.traveller_id ?? null,
                    saved_card_id: selectedCard?.id ?? null,
                    card_brand: selectedCard?.brand ?? null,
                    card_last4: selectedCard?.last4 ?? null,
                    idempotency_key: input.idempotency_key,
                    provider: this.provider.name,
                    amount_piasters: input.amount_piasters,
                    currency,
                    status: PaymentStatus.PENDING,
                    expires_at: input.expires_at ? new Date(input.expires_at) : null,
                }),
            );
        }

        existing.saved_card_id = selectedCard?.id ?? existing.saved_card_id;
        existing.card_brand = selectedCard?.brand ?? existing.card_brand;
        existing.card_last4 = selectedCard?.last4 ?? existing.card_last4;
        existing.amount_piasters = input.amount_piasters;
        existing.currency = currency;
        existing.failure_reason = null;
        if (input.expires_at) {
            existing.expires_at = new Date(input.expires_at);
        }
        return this.paymentRepo.save(existing);
    }

    private async resolveAndValidateSavedCard(
        savedCardId: string,
        travellerId: string,
    ): Promise<SavedCard> {
        const card = await this.savedCardRepo.findOne({ where: { id: savedCardId } });
        if (!card || !travellerId || card.travellerId !== travellerId) {
            throw new RpcException({
                code: GrpcStatus.NOT_FOUND,
                message: 'SAVED_CARD_NOT_FOUND',
            });
        }

        if (this.savedCardPolicy.isCardExpired(card.expMonth, card.expYear)) {
            throw new RpcException({
                code: GrpcStatus.FAILED_PRECONDITION,
                message: 'SAVED_CARD_EXPIRED',
            });
        }

        return card;
    }

    private validateInitiateInput(input: InitiatePaymentCommand): void {
        if (!input.idempotency_key) {
            throw new RpcException({
                code: GrpcStatus.INVALID_ARGUMENT,
                message: 'idempotency_key is required for initiatePayment',
            });
        }
        if (!Number.isInteger(input.amount_piasters) || input.amount_piasters <= 0) {
            throw new RpcException({
                code: GrpcStatus.INVALID_ARGUMENT,
                message: 'amount_piasters must be a positive integer',
            });
        }
    }
}