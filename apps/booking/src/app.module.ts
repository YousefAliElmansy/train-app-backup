import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { bookingConfig } from './config/config';
import { configValidationSchema } from './config/config.schema';
import { DatabaseModule } from './database/database.module';
import { BookingsModule } from './modules/bookings/bookings.module';

@Module({
    imports: [
        ConfigModule.forRoot({
            isGlobal: true,
            load: [bookingConfig],
            validationSchema: configValidationSchema,
        }),
        ScheduleModule.forRoot(),
        DatabaseModule,
        BookingsModule,
    ],
})
export class AppModule { }