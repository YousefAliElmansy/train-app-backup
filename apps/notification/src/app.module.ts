import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MailModule } from './modules/mail/mail.module';
import { ConsumersModule } from './modules/consumers/consumers.module';
import { ProcessedEvent } from 'libs/inbox/src';
import mailConfig from './config/mail.config';
import rmqConfig from './config/rmq.config';

@Module({
    imports: [
        ConfigModule.forRoot({
            isGlobal: true,
            load: [mailConfig, rmqConfig],
            envFilePath: '.env',
        }),
        TypeOrmModule.forRootAsync({
            imports: [ConfigModule],
            inject: [ConfigService],
            useFactory: (config: ConfigService) => ({
                type: 'postgres',
                host: config.get<string>('DB_HOST'),
                port: config.get<number>('DB_PORT'),
                username: config.get<string>('DB_USER'),
                password: config.get<string>('DB_PASS'),
                database: config.get<string>('DB_NAME'),
                entities: [ProcessedEvent],
                synchronize: false,
            }),
        }),
        MailModule,
        ConsumersModule,
    ],
})
export class AppModule { }