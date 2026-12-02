import { Controller } from '@nestjs/common';
import { GrpcMethod } from '@nestjs/microservices';
import { ListSavedPassengersUseCase } from './use-cases/saved-passengers/list-saved-passengers.use-case';
import {
    AddSavedPassengerInput,
    AddSavedPassengerUseCase,
} from './use-cases/saved-passengers/add-saved-passenger.use-case';
import {
    UpdateSavedPassengerInput,
    UpdateSavedPassengerUseCase,
} from './use-cases/saved-passengers/update-saved-passenger.use-case';
import { DeleteSavedPassengerUseCase } from './use-cases/saved-passengers/delete-saved-passenger.use-case';
import { ResolvePassengersForBookingUseCase } from './use-cases/saved-passengers/resolve-passengers-for-booking.use-case';
import { CompleteProfileInput, CompleteProfileUseCase } from './use-cases/profile/complete-profile.use-case';
import { GetProfileUseCase } from './use-cases/profile/get-profile.use-case';

@Controller()
export class UsersController {
    constructor(
        private readonly getProfileUseCase: GetProfileUseCase,
        private readonly completeProfileUseCase: CompleteProfileUseCase,
        private readonly listSavedPassengersUseCase: ListSavedPassengersUseCase,
        private readonly addSavedPassengerUseCase: AddSavedPassengerUseCase,
        private readonly updateSavedPassengerUseCase: UpdateSavedPassengerUseCase,
        private readonly deleteSavedPassengerUseCase: DeleteSavedPassengerUseCase,
        private readonly resolvePassengersForBookingUseCase: ResolvePassengersForBookingUseCase,
    ) { }

    @GrpcMethod('IdentityService', 'GetProfile')
    getProfile(data: { userId: string }) {
        return this.getProfileUseCase.execute(data.userId);
    }

    @GrpcMethod('IdentityService', 'CompleteProfile')
    completeProfile(data: CompleteProfileInput) {
        return this.completeProfileUseCase.execute(data);
    }

    @GrpcMethod('IdentityService', 'GetSavedPassengers')
    getSavedPassengers(data: { userId: string }) {
        return this.listSavedPassengersUseCase.execute(data.userId);
    }

    @GrpcMethod('IdentityService', 'AddSavedPassenger')
    addSavedPassenger(data: AddSavedPassengerInput) {
        return this.addSavedPassengerUseCase.execute(data);
    }

    @GrpcMethod('IdentityService', 'UpdateSavedPassenger')
    updateSavedPassenger(data: UpdateSavedPassengerInput) {
        return this.updateSavedPassengerUseCase.execute(data);
    }

    @GrpcMethod('IdentityService', 'DeleteSavedPassenger')
    deleteSavedPassenger(data: { userId: string; passengerId: string }) {
        return this.deleteSavedPassengerUseCase.execute(data.userId, data.passengerId);
    }

    @GrpcMethod('IdentityService', 'ResolvePassengersForBooking')
    resolvePassengersForBooking(data: { userId: string; passengerIds: string[] }) {
        return this.resolvePassengersForBookingUseCase.execute(data.userId, data.passengerIds);
    }
}