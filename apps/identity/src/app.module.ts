import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { identityConfig } from './config/config';
import { configValidationSchema } from './config/config.schema';
import { DatabaseModule } from './database/database.module';
import { UsersModule } from './modules/users/users.module';
import { AuthModule } from './modules/auth/auth.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [identityConfig],
      validationSchema: configValidationSchema,
    }),

    DatabaseModule,
    UsersModule,
    AuthModule,
  ],
})
export class AppModule { }