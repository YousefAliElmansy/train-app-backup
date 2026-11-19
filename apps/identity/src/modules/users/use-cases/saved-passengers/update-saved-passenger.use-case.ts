import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode } from '@app/common';
import { User } from '../../entities/user.entity';
import { SavedPassenger } from '../../entities/saved-passenger.entity';
import { UsersService } from '../../users.service';
import { EgyptianIdentityValidator } from '../../validators/egyptian-identity.validator';
import { SavedPassengerMapper } from './saved-passenger.mapper';

export interface UpdateSavedPassengerInput {
    userId: string;
    passengerId: string;
    firstName?: string;
    lastName?: string;
    nationalId?: string;
}

@Injectable()
export class UpdateSavedPassengerUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly usersService: UsersService,
        private readonly validator: EgyptianIdentityValidator,
        private readonly mapper: SavedPassengerMapper,
    ) { }

    async execute(input: UpdateSavedPassengerInput) {
        try {
            const updated = await this.dataSource.transaction(async (manager) => {
                const passenger = await manager
                    .createQueryBuilder(SavedPassenger, 'p')
                    .setLock('pessimistic_write')
                    .where('p.id = :id AND p.user_id = :userId', {
                        id: input.passengerId,
                        userId: input.userId,
                    })
                    .getOne();

                if (!passenger) {
                    this.validator.throwRpc(GrpcStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Saved passenger not found.');
                }

                passenger.first_name = input.firstName
                    ? this.validator.validateName(input.firstName, 'firstName', 'First name')
                    : passenger.first_name;
                passenger.last_name = input.lastName
                    ? this.validator.validateName(input.lastName, 'lastName', 'Last name')
                    : passenger.last_name;

                if (input.nationalId) {
                    await this.applyNationalIdUpdate(passenger, input.nationalId, input.userId);
                }

                const saved = await manager.save(SavedPassenger, passenger);

                if (passenger.is_self) {
                    await this.syncSelfUserRecord(manager, input.userId, saved);
                }

                return saved;
            });

            return this.mapper.toDto(updated);
        } catch (err) {
            this.mapper.handleUniqueConstraintError(err);
        }
    }

    private async applyNationalIdUpdate(passenger: SavedPassenger, rawNid: string, userId: string) {
        const normalizedNid = this.validator.normalizeAndValidateNationalId(rawNid);
        const nextHash = this.usersService.hashNationalId(normalizedNid);

        if (passenger.national_id_hash.equals(nextHash)) return;

        if (passenger.is_locked) {
            this.validator.throwRpc(
                GrpcStatus.FAILED_PRECONDITION,
                ErrorCode.NATIONAL_ID_IMMUTABLE,
                'National ID cannot be modified after a ticket has been issued for this passenger.',
            );
        }

        if (passenger.is_self) {
            const nidOwner = await this.usersService.findByNationalId(normalizedNid);
            if (nidOwner && nidOwner.id !== userId) {
                this.validator.throwRpc(
                    GrpcStatus.ALREADY_EXISTS,
                    ErrorCode.AUTH_NATIONAL_ID_TAKEN,
                    'This National ID is already linked to another account.',
                );
            }
        }

        passenger.national_id_hash = nextHash;
        passenger.national_id_enc = this.usersService.encryptNationalId(normalizedNid);
    }

    private async syncSelfUserRecord(manager: EntityManager, userId: string, passenger: SavedPassenger) {
        await manager.update(
            User,
            { id: userId },
            {
                first_name: passenger.first_name,
                last_name: passenger.last_name,
                national_id_hash: passenger.national_id_hash,
                national_id_enc: passenger.national_id_enc,
            },
        );
    }
}