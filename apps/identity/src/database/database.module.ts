import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { User } from '../modules/users/entities/user.entity';

import { migrations } from './migrations/index';
import { RefreshSession } from '../modules/users/entities/refresh-session.entity';
import { VerificationCode } from '../modules/users/entities/verification-code.entity';
import { OutboxEvent } from 'libs/outbox/src';
import { RevokedToken } from '../modules/users/entities/revoked-token.entity';
import { SavedPassenger } from '../modules/users/entities/saved-passenger.entity';

@Module({
    imports: [
        TypeOrmModule.forRootAsync({
            inject: [ConfigService],
            useFactory: (config: ConfigService) => ({
                type: 'postgres',
                host: config.get<string>('identity.database.host'),
                port: config.get<number>('identity.database.port'),
                username: config.get<string>('identity.database.username'),
                password: config.get<string>('identity.database.password'),
                database: config.get<string>('identity.database.name'),
                entities: [User, RefreshSession, RevokedToken, SavedPassenger, VerificationCode, OutboxEvent],
                migrations: migrations,
                synchronize: false,
                migrationsRun: true,
            }),
        }),
    ],
})
export class DatabaseModule { }