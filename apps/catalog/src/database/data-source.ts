import { DataSource, DataSourceOptions } from 'typeorm';
import * as dotenv from 'dotenv';
import { OutboxEvent } from 'libs/outbox/src';
import { Governorate } from '../modules/stations/entities/governorate.entity';
import { Station } from '../modules/stations/entities/station.entity';
import { CoachClass } from '../modules/trips/entities/coach-class.entity';
import { Train } from '../modules/trips/entities/train.entity';
import { Coach } from '../modules/trips/entities/coach.entity';
import { Seat } from '../modules/trips/entities/seat.entity';
import { Schedule } from '../modules/trips/entities/schedule.entity';
import { ScheduleStop } from '../modules/trips/entities/schedule-stop.entity';
import { ScheduledTrip } from '../modules/trips/entities/scheduled-trip.entity';
import { TripFare } from '../modules/trips/entities/trip-fare.entity';
import { migrations } from './migrations';
import { RecentSearch } from '../modules/trips/entities/recent-search.entity';
import { CatalogInboxEvent } from '../modules/trips/entities/catalog-inbox-event.entity';
import { CatalogAuditLog } from '../modules/trips/entities/catalog-audit-log.entity';

dotenv.config();

export const dataSourceOptions: DataSourceOptions = {
    type: 'postgres',
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432', 10),
    username: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASS || 'postgres',
    database: process.env.DB_NAME || 'catalog_db',
    entities: [
        Governorate,
        Station,
        CoachClass,
        Train,
        Coach,
        Seat,
        Schedule,
        ScheduleStop,
        ScheduledTrip,
        TripFare,
        RecentSearch,
        OutboxEvent,
        CatalogInboxEvent,
        CatalogAuditLog,
    ],
    migrations: migrations,
    synchronize: false,
};

const dataSource = new DataSource(dataSourceOptions);
export default dataSource;