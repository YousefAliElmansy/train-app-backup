import { Module } from '@nestjs/common';
import { PaymentClientModule } from '../../clients/payment-client.module';
import { SavedCardsController } from './saved-cards.controller';
import { BookableGuard } from '../../common/guards/bookable.guard';
import { IdentityClientModule } from '../../clients';
import { RefundsController } from './refunds.controller';

@Module({
    imports: [PaymentClientModule, IdentityClientModule],
    controllers: [SavedCardsController, RefundsController],
    providers: [BookableGuard]
})
export class PaymentsModule { }