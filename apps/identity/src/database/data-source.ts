import { DataSource, DataSourceOptions } from 'typeorm';
import * as dotenv from 'dotenv';
import { User } from '../modules/users/entities/user.entity';

import { migrations } from './migrations';
import { RefreshSession } from '../modules/users/entities/refresh-session.entity';
import { VerificationCode } from '../modules/users/entities/verification-code.entity';
import { OutboxEvent } from 'libs/outbox/src';
import { SavedPassenger } from '../modules/users/entities/saved-passenger.entity';
import { RevokedToken } from '../modules/users/entities/revoked-token.entity';

dotenv.config();

export const dataSourceOptions: DataSourceOptions = {
    type: 'postgres',
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432', 10),
    username: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASS || 'postgres',
    database: process.env.DB_NAME || 'identity_db',
    entities: [User, RefreshSession, VerificationCode, SavedPassenger, RevokedToken, OutboxEvent],
    migrations: migrations,
    synchronize: false,
};

const dataSource = new DataSource(dataSourceOptions);
export default dataSource;