import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { OutboxEvent, OutboxModule } from 'libs/outbox/src';

import { SeatsModule } from '../seats/seats.module';
import { InvHold } from './entities/inv-hold.entity';
import { InvOccupation } from './entities/inv-occupation.entity';
import { HoldsRepository } from './repositories/holds.repository';
import { NationalIdCryptoHelper } from './helpers/national-id-crypto.helper';
import { HoldWindowPolicy } from './policies/hold-window.policy';
import { HoldOutboxHelper } from './helpers/hold-outbox.helper';
import { HoldMapperHelper } from './helpers/hold-mapper.helper';
import { CreateHoldUseCase } from './use-cases/create-hold.use-case';
import { ExtendHoldUseCase } from './use-cases/extend-hold.use-case';
import { ReleaseHoldUseCase } from './use-cases/release-hold.use-case';
import { SweepExpiredHoldsUseCase } from './use-cases/sweep-expired-holds.use-case';
import { HoldExpiryService } from './services/hold-expiry.service';
import { InventoryOutboxProcessor } from './processors/inventory-outbox.processor';
import { HoldsService } from './holds.service';
import { HoldsController } from './holds.controller';
import { ConfirmHoldUseCase } from './use-cases/confirm-hold.use-case';

@Module({
    imports: [
        ScheduleModule.forRoot(),
        OutboxModule,
        TypeOrmModule.forFeature([InvHold, InvOccupation, OutboxEvent]),
        SeatsModule,
    ],
    controllers: [HoldsController],
    providers: [
        HoldsRepository,
        NationalIdCryptoHelper,
        HoldWindowPolicy,
        HoldOutboxHelper,
        HoldMapperHelper,
        CreateHoldUseCase,
        ExtendHoldUseCase,
        ReleaseHoldUseCase,
        ConfirmHoldUseCase,
        SweepExpiredHoldsUseCase,
        HoldExpiryService,
        InventoryOutboxProcessor,
        HoldsService,
    ],
    exports: [HoldsService],
})
export class HoldsModule { }