import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { ConfigModule } from '@nestjs/config';
import { OutboxEvent } from './entities/outbox-event.entity';
import { OutboxService } from './services/outbox.service';
import { OutboxCleanupProcessor } from './processors/outbox-cleanup.processor';

@Module({
    imports: [
        TypeOrmModule.forFeature([OutboxEvent]),
        ScheduleModule.forRoot(),
        ConfigModule,
    ],
    providers: [OutboxService, OutboxCleanupProcessor],
    exports: [OutboxService, TypeOrmModule],
})
export class OutboxModule { }