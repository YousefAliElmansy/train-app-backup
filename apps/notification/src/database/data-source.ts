import 'reflect-metadata';
import { config } from 'dotenv';
import { DataSource } from 'typeorm';
import { ProcessedEvent } from 'libs/inbox/src';
import { CreateProcessedEventsTable1732750000000 } from './migrations/1732750000000-CreateProcessedEventsTable';

config({ path: '.env' });

export const AppDataSource = new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST ?? 'localhost',
  port: Number(process.env.DB_PORT ?? 5432),
  username: process.env.DB_USER ?? 'postgres',
  password: process.env.DB_PASS ?? 'postgres',
  database: process.env.DB_NAME ?? 'notification_db',
  entities: [ProcessedEvent],
  migrations: [CreateProcessedEventsTable1732750000000],
  synchronize: false,
});