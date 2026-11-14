import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from './entities/user.entity';
import { UsersRepository } from './users.repository';
import { UsersService } from './users.service';
import { identityConfig } from '../../config/config';
import { ConfigModule } from '@nestjs/config';

@Module({
    imports: [TypeOrmModule.forFeature([User]), ConfigModule.forFeature(identityConfig)],
    providers: [UsersRepository, UsersService],
    exports: [UsersService, UsersRepository],
})
export class UsersModule { }