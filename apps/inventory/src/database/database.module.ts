import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { InvTrip } from '../modules/seats/entities/inv-trip.entity';
import { InvTripStop } from '../modules/seats/entities/inv-trip-stop.entity';
import { InvSeat } from '../modules/seats/entities/inv-seat.entity';
import { InvHold } from '../modules/holds/entities/inv-hold.entity';
import { InvOccupation } from '../modules/holds/entities/inv-occupation.entity';
import { migrations } from './migrations';
import { OutboxEvent } from 'libs/outbox/src';
import { ProcessedEvent } from 'libs/inbox/src';

@Module({
    imports: [
        TypeOrmModule.forRootAsync({
            inject: [ConfigService],
            useFactory: (config: ConfigService) => ({
                type: 'postgres',
                host: config.get<string>('inventory.database.host'),
                port: config.get<number>('inventory.database.port'),
                username: config.get<string>('inventory.database.username'),
                password: config.get<string>('inventory.database.password'),
                database: config.get<string>('inventory.database.name'),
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