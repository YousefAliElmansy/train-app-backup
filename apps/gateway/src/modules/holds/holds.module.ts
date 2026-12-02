import { Module } from '@nestjs/common';
import { IdentityClientModule, InventoryClientModule } from '../../clients';
import { BookableGuard } from '../../common/guards/bookable.guard';
import { HoldsController } from './holds.controller';

@Module({
    imports: [InventoryClientModule, IdentityClientModule],
    controllers: [HoldsController],
    providers: [BookableGuard],
})
export class HoldsModule { }