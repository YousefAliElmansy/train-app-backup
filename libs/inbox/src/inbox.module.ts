import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { ProcessedEvent } from './entities/processed-event.entity';
import { InboxService } from './services/inbox.service';
import { InboxCleanupProcessor } from './processors/inbox-cleanup.processor';

@Module({
    imports: [
        TypeOrmModule.forFeature([ProcessedEvent]),
    ],
    providers: [InboxService, InboxCleanupProcessor],
    exports: [TypeOrmModule, InboxService],
})
export class InboxModule { }