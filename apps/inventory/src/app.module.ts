import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CacheModule } from 'libs/cache/src';
import { inventoryConfig } from './config/config';
import { configValidationSchema } from './config/config.schema';
import { DatabaseModule } from './database/database.module';
import { SeatsModule } from './modules/seats/seats.module';
import { HoldsModule } from './modules/holds/holds.module';

@Module({
    imports: [
        ConfigModule.forRoot({
            isGlobal: true,
            load: [inventoryConfig],
            validationSchema: configValidationSchema,
        }),
        CacheModule.register({
            host: process.env.REDIS_HOST ?? 'localhost',
            port: Number(process.env.REDIS_PORT) || 6379,
            password: process.env.REDIS_PASSWORD || undefined,
        }),
        DatabaseModule,
        SeatsModule,
        HoldsModule,
    ],
})
export class AppModule { }