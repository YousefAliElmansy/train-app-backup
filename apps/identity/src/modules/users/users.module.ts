import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule } from '@nestjs/config';
import { OutboxModule } from 'libs/outbox/src';
import { User } from './entities/user.entity';
import { SavedPassenger } from './entities/saved-passenger.entity';
import { UsersRepository } from './users.repository';
import { UsersService } from './users.service';
import { identityConfig } from '../../config/config';
import { UsersController } from './users.controller';
import { EgyptianIdentityValidator } from './validators/egyptian-identity.validator';
import { DeleteSavedPassengerUseCase } from './use-cases/saved-passengers/delete-saved-passenger.use-case';
import { UpdateSavedPassengerUseCase } from './use-cases/saved-passengers/update-saved-passenger.use-case';
import { AddSavedPassengerUseCase } from './use-cases/saved-passengers/add-saved-passenger.use-case';
import { ListSavedPassengersUseCase } from './use-cases/saved-passengers/list-saved-passengers.use-case';
import { SavedPassengerMapper } from './use-cases/saved-passengers/saved-passenger.mapper';
import { ProfileMapper } from './use-cases/profile/profile.mapper';
import { GetProfileUseCase } from './use-cases/profile/get-profile.use-case';
import { CompleteProfileUseCase } from './use-cases/profile/complete-profile.use-case';
import { ResolvePassengersForBookingUseCase } from './use-cases/saved-passengers/resolve-passengers-for-booking.use-case';

@Module({
    imports: [
        TypeOrmModule.forFeature([User, SavedPassenger]),
        ConfigModule.forFeature(identityConfig),
        OutboxModule,
    ],
    controllers: [UsersController],
    providers: [
        UsersRepository,
        UsersService,
        EgyptianIdentityValidator,
        ProfileMapper,
        GetProfileUseCase,
        CompleteProfileUseCase,
        SavedPassengerMapper,
        ListSavedPassengersUseCase,
        AddSavedPassengerUseCase,
        UpdateSavedPassengerUseCase,
        DeleteSavedPassengerUseCase,
        ResolvePassengersForBookingUseCase
    ],
    exports: [UsersService, UsersRepository, EgyptianIdentityValidator, ResolvePassengersForBookingUseCase],
})
export class UsersModule { }