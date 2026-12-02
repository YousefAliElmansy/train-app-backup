import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProcessedEvent } from 'libs/inbox/src';
import { migrations } from './migrations';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        host: config.get<string>('notification.database.host'),
        port: Number(config.get<number>('notification.database.port') ?? 5432),
        username: config.get<string>('notification.database.username'),
        password: config.get<string>('notification.database.password'),
        database: config.get<string>('notification.database.name'),
        entities: [ProcessedEvent],
        migrations: migrations,
        synchronize: false,
        migrationsRun: true,
      }),
    }),
  ],
})
export class DatabaseModule { }