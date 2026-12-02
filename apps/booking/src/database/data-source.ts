import { DataSource, DataSourceOptions } from 'typeorm';
import * as dotenv from 'dotenv';
import { OutboxEvent } from 'libs/outbox/src';
import { ProcessedEvent } from 'libs/inbox/src';
import { Booking } from '../modules/bookings/entities/booking.entity';
import { BookingPassenger } from '../modules/bookings/entities/booking-passenger.entity';
import { BookingLeg } from '../modules/bookings/entities/booking-leg.entity';
import { BookingSeatAssignment } from '../modules/bookings/entities/booking-seat-assignment.entity';
import { migrations } from './migrations';
import { BookingSagaStep } from '../modules/bookings/entities/booking-saga-step.entity';
import { Ticket } from '../modules/bookings/entities/ticket.entity';

dotenv.config();

export const dataSourceOptions: DataSourceOptions = {
    type: 'postgres',
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432', 10),
    username: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASS || 'postgres',
    database: process.env.DB_NAME || 'booking_db',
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
    migrations: migrations,
    synchronize: false,
};

const dataSource = new DataSource(dataSourceOptions);
export default dataSource;