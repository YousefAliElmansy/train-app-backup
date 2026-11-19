import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode } from '@app/common';
import { SavedPassenger } from '../../entities/saved-passenger.entity';
import { EgyptianIdentityValidator } from '../../validators/egyptian-identity.validator';

@Injectable()
export class DeleteSavedPassengerUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly validator: EgyptianIdentityValidator,
    ) { }

    async execute(userId: string, passengerId: string) {
        const repo = this.dataSource.getRepository(SavedPassenger);
        const passenger = await repo.findOne({
            where: { id: passengerId, user_id: userId },
        });

        if (!passenger) {
            this.validator.throwRpc(GrpcStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Saved passenger not found.');
        }

        if (passenger.is_self) {
            this.validator.throwRpc(
                GrpcStatus.FAILED_PRECONDITION,
                ErrorCode.SELF_PASSENGER_CANNOT_BE_DELETED,
                'Your self passenger profile cannot be deleted.',
            );
        }

        await repo.delete({ id: passenger.id });
        return { success: true };
    }
}