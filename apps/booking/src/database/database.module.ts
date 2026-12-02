import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { OutboxEvent } from 'libs/outbox/src';
import { ProcessedEvent } from 'libs/inbox/src';
import { Booking } from '../modules/bookings/entities/booking.entity';
import { BookingPassenger } from '../modules/bookings/entities/booking-passenger.entity';
import { BookingLeg } from '../modules/bookings/entities/booking-leg.entity';
import { BookingSeatAssignment } from '../modules/bookings/entities/booking-seat-assignment.entity';
import { migrations } from './migrations';
import { BookingSagaStep } from '../modules/bookings/entities/booking-saga-step.entity';
import { Ticket } from '../modules/bookings/entities/ticket.entity';

@Module({
    imports: [
        TypeOrmModule.forRootAsync({
            inject: [ConfigService],
            useFactory: (config: ConfigService) => ({
                type: 'postgres',
                host: config.get<string>('booking.database.host'),
                port: config.get<number>('booking.database.port'),
                username: config.get<string>('booking.database.username'),
                password: config.get<string>('booking.database.password'),
                database: config.get<string>('booking.database.name'),
                entities: [
                    Booking,
                    BookingPassenger,
                    BookingLeg,
                    BookingSeatAssignment,
                    BookingSagaStep,
                    OutboxEvent,
                    ProcessedEvent,
                    Ticket,
                ],
                migrations,
                synchronize: false,
                migrationsRun: true,
                extra: {
                    max: 50,
                    min: 5,
                    idleTimeoutMillis: 30000,
                    connectionTimeoutMillis: 5000,
                    statement_timeout: 5000,
                },
            }),
        }),
    ],
})
export class DatabaseModule { }