import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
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
import { migrations } from './migrations/index';
import { RecentSearch } from '../modules/trips/entities/recent-search.entity';
import { CatalogInboxEvent } from '../modules/trips/entities/catalog-inbox-event.entity';
import { CatalogAuditLog } from '../modules/trips/entities/catalog-audit-log.entity';

@Module({
    imports: [
        TypeOrmModule.forRootAsync({
            inject: [ConfigService],
            useFactory: (config: ConfigService) => ({
                type: 'postgres',
                host: config.get<string>('catalog.database.host'),
                port: config.get<number>('catalog.database.port'),
                username: config.get<string>('catalog.database.username'),
                password: config.get<string>('catalog.database.password'),
                database: config.get<string>('catalog.database.name'),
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