import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module'; import { InboxModule } from 'libs/inbox/src';
import { AuthEventsConsumer } from './auth-events.consumer';


@Module({
    imports: [MailModule, InboxModule],
    controllers: [AuthEventsConsumer],
})
export class ConsumersModule { }