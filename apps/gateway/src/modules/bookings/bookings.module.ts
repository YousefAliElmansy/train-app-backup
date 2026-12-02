import { Module } from '@nestjs/common';
import { BookingClientModule } from '../../clients/booking-client.module';
import { IdentityClientModule } from '../../clients/identity-client.module';
import { BookingsController } from './bookings.controller';
import { TicketsController } from './tickets.controller';

@Module({
    imports: [BookingClientModule, IdentityClientModule],
    controllers: [BookingsController, TicketsController],
})
export class BookingsModule { }