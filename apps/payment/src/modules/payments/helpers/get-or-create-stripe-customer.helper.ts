import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { StripeCustomer } from '../entities/stripe-customer.entity';
import { StripeCardsAdapter } from './stripe-cards.adapter';

@Injectable()
export class GetOrCreateStripeCustomerHelper {
    constructor(
        private readonly dataSource: DataSource,
        @InjectRepository(StripeCustomer)
        private readonly customerRepo: Repository<StripeCustomer>,
        private readonly stripeAdapter: StripeCardsAdapter,
    ) { }

    async execute(travellerId: string): Promise<string> {
        const existing = await this.customerRepo.findOne({ where: { travellerId } });
        if (existing) {
            return existing.stripeCustomerId;
        }

        const stripeCustomerId = await this.stripeAdapter.createCustomerForTraveller(travellerId);

        try {
            await this.dataSource.transaction(async (em) => {
                const recheck = await em.findOne(StripeCustomer, { where: { travellerId } });
                if (recheck) {
                    return;
                }
                await em.save(
                    StripeCustomer,
                    em.create(StripeCustomer, {
                        travellerId,
                        stripeCustomerId,
                    }),
                );
            });
        } catch (err: any) {
            // Concurrent request may have inserted the row for this travellerId
            const pgCode = err?.code ?? err?.driverError?.code;
            if (pgCode !== '23505') {
                throw err;
            }
        }

        const finalRecord = await this.customerRepo.findOne({ where: { travellerId } });
        if (!finalRecord) {
            throw new Error(`Failed to resolve Stripe customer for traveller [${travellerId}]`);
        }

        return finalRecord.stripeCustomerId;
    }
}