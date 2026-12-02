import { DataSource, DataSourceOptions } from 'typeorm';
import * as dotenv from 'dotenv';
import { InvTrip } from '../modules/seats/entities/inv-trip.entity';
import { InvTripStop } from '../modules/seats/entities/inv-trip-stop.entity';
import { InvSeat } from '../modules/seats/entities/inv-seat.entity';
import { InvHold } from '../modules/holds/entities/inv-hold.entity';
import { InvOccupation } from '../modules/holds/entities/inv-occupation.entity';
import { migrations } from './migrations';
import { OutboxEvent } from 'libs/outbox/src';
import { ProcessedEvent } from 'libs/inbox/src';

dotenv.config();

export const dataSourceOptions: DataSourceOptions = {
    type: 'postgres',
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432', 10),
    username: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASS || 'postgres',
    database: process.env.DB_NAME || 'inventory_db',
    entities: [
        InvTrip,
        InvTripStop,
        InvSeat,
        InvHold,
        InvOccupation,
        OutboxEvent,
        ProcessedEvent,
    ],
    migrations: migrations,
    synchronize: false,
};

const dataSource = new DataSource(dataSourceOptions);
export default dataSource;