import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { IdentityClientModule } from '../../clients/identity-client.module';
import { BookableGuard } from '../../common/guards/bookable.guard';
import { JwtAuthModule } from 'libs/auth/src';

@Module({
  imports: [IdentityClientModule, JwtAuthModule],
  controllers: [AuthController],
  providers: [BookableGuard],
  exports: [BookableGuard],
})
export class AuthModule { }
