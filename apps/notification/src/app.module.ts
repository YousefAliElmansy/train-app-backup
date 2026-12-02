import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DatabaseModule } from './database/database.module';
import { MailModule } from './modules/mail/mail.module';
import { ConsumersModule } from './modules/consumers/consumers.module';

import mailConfig from './config/mail.config';
import rmqConfig from './config/rmq.config';
import { notificationConfig } from './config/config';
import { configValidationSchema } from './config/config.schema';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
      load: [notificationConfig, mailConfig, rmqConfig],
      validationSchema: configValidationSchema,
    }),
    DatabaseModule,
    MailModule,
    ConsumersModule,
  ],
})
export class AppModule { }