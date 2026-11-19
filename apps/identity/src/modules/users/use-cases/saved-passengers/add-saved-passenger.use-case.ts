import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode } from '@app/common';
import { User } from '../../entities/user.entity';
import { SavedPassenger } from '../../entities/saved-passenger.entity';
import { UsersService } from '../../users.service';
import { EgyptianIdentityValidator } from '../../validators/egyptian-identity.validator';
import { SavedPassengerMapper } from './saved-passenger.mapper';
import { MAX_EXTRA_PASSENGERS } from './list-saved-passengers.use-case';

export interface AddSavedPassengerInput {
    userId: string;
    firstName: string;
    lastName: string;
    nationalId: string;
}

@Injectable()
export class AddSavedPassengerUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly usersService: UsersService,
        private readonly validator: EgyptianIdentityValidator,
        private readonly mapper: SavedPassengerMapper,
    ) { }

    async execute(input: AddSavedPassengerInput) {
        const firstName = this.validator.validateName(input.firstName, 'firstName', 'First name');
        const lastName = this.validator.validateName(input.lastName, 'lastName', 'Last name');
        const normalizedNid = this.validator.normalizeAndValidateNationalId(input.nationalId);

        const nidHash = this.usersService.hashNationalId(normalizedNid);
        const nidEnc = this.usersService.encryptNationalId(normalizedNid);

        try {
            const created = await this.dataSource.transaction(async (manager) => {
                const user = await manager
                    .createQueryBuilder(User, 'u')
                    .setLock('pessimistic_write')
                    .where('u.id = :id', { id: input.userId })
                    .getOne();

                if (!user) {
                    this.validator.throwRpc(GrpcStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'User not found.');
                }

                const existing = await manager.find(SavedPassenger, {
                    where: { user_id: input.userId },
                });

                const extraCount = existing.filter((p) => !p.is_self).length;
                if (extraCount >= MAX_EXTRA_PASSENGERS) {
                    this.validator.throwRpc(
                        GrpcStatus.FAILED_PRECONDITION,
                        ErrorCode.SAVED_PASSENGERS_LIMIT_REACHED,
                        `You cannot save more than ${MAX_EXTRA_PASSENGERS} additional passengers.`,
                    );
                }

                if (existing.some((p) => p.national_id_hash.equals(nidHash))) {
                    this.validator.throwRpc(
                        GrpcStatus.ALREADY_EXISTS,
                        ErrorCode.PASSENGER_NATIONAL_ID_DUPLICATE,
                        'This National ID is already in your saved passengers list.',
                    );
                }

                const passenger = manager.create(SavedPassenger, {
                    user_id: input.userId,
                    first_name: firstName,
                    last_name: lastName,
                    national_id_enc: nidEnc,
                    national_id_hash: nidHash,
                    is_self: false,
                    is_locked: false,
                });

                return manager.save(SavedPassenger, passenger);
            });

            return this.mapper.toDto(created);
        } catch (err) {
            this.mapper.handleUniqueConstraintError(err);
        }
    }
}