import { Injectable } from '@nestjs/common';
import { GetOrCreateStripeCustomerHelper } from '../helpers/get-or-create-stripe-customer.helper';
import { StripeCardsAdapter } from '../helpers/stripe-cards.adapter';


@Injectable()
export class StartCardSetupUseCase {
    constructor(
        private readonly customerHelper: GetOrCreateStripeCustomerHelper,
        private readonly stripeAdapter: StripeCardsAdapter,
    ) { }

    async execute(params: {
        travellerId: string;
        idempotencyKey?: string;
    }): Promise<{ setupIntentId: string; clientSecret: string | null }> {
        const stripeCustomerId = await this.customerHelper.execute(params.travellerId);

        // Returns only what the client SDK needs to complete setup; never log clientSecret
        return this.stripeAdapter.createSetupIntent({
            stripeCustomerId,
            travellerId: params.travellerId,
            idempotencyKey: params.idempotencyKey,
        });
    }
}