import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { catalogConfig } from './config/config';
import { configValidationSchema } from './config/config.schema';
import { StationsModule } from './modules/stations/stations.module';
import { DatabaseModule } from './database/database.module';
import { CacheModule } from 'libs/cache/src';
import { TripsModule } from './modules/trips/trips.module';

@Module({
    imports: [
        ConfigModule.forRoot({
            isGlobal: true,
            load: [catalogConfig],
            validationSchema: configValidationSchema,
        }),
        CacheModule.register({
            host: process.env.REDIS_HOST ?? 'localhost',
            port: Number(process.env.REDIS_PORT) || 6379,
            password: process.env.REDIS_PASSWORD || undefined,
            maxRetriesPerRequest: 1,
            connectTimeout: 2000,
            commandTimeout: 1500,
            enableOfflineQueue: false,
        }),
        DatabaseModule,
        StationsModule,
        TripsModule,
    ],
})
export class AppModule { }