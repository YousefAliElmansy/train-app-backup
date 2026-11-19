import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { status as GrpcStatus } from '@grpc/grpc-js';
import * as crypto from 'crypto';
import { ErrorCode } from '@app/common';
import { OutboxService } from 'libs/outbox/src/services/outbox.service';
import { User } from '../../entities/user.entity';
import { SavedPassenger } from '../../entities/saved-passenger.entity';
import { UsersService } from '../../users.service';
import { EgyptianIdentityValidator } from '../../validators/egyptian-identity.validator';
import { ProfileMapper } from './profile.mapper';

export interface CompleteProfileInput {
    userId: string;
    firstName?: string;
    lastName?: string;
    phone: string;
    nationalId: string;
    correlationId?: string;
}

@Injectable()
export class CompleteProfileUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly usersService: UsersService,
        private readonly validator: EgyptianIdentityValidator,
        private readonly outboxService: OutboxService,
        private readonly mapper: ProfileMapper,
    ) { }

    async execute(input: CompleteProfileInput) {
        const normalizedPhone = this.validator.normalizeAndValidatePhone(input.phone);
        const normalizedNationalId = this.validator.normalizeAndValidateNationalId(input.nationalId);

        const existingUser = await this.dataSource.getRepository(User).findOne({
            where: { id: input.userId },
        });
        if (!existingUser) {
            this.validator.throwRpc(GrpcStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'User not found.');
        }

        const firstName = input.firstName
            ? this.validator.validateName(input.firstName, 'firstName', 'First name')
            : existingUser.first_name;
        const lastName = input.lastName
            ? this.validator.validateName(input.lastName, 'lastName', 'Last name')
            : existingUser.last_name;

        await this.ensureUniqueContacts(existingUser.id, normalizedPhone, normalizedNationalId);

        const nationalIdHash = this.usersService.hashNationalId(normalizedNationalId);
        const nationalIdEnc = this.usersService.encryptNationalId(normalizedNationalId);

        try {
            const updatedUser = await this.dataSource.transaction(async (manager) => {
                const user = await manager
                    .createQueryBuilder(User, 'u')
                    .setLock('pessimistic_write')
                    .where('u.id = :id', { id: input.userId })
                    .getOneOrFail();

                const wasCompleted = Boolean(user.national_id_hash && user.phone);

                user.first_name = firstName;
                user.last_name = lastName;
                user.phone = normalizedPhone;
                user.national_id_enc = nationalIdEnc;
                user.national_id_hash = nationalIdHash;
                if (!user.profile_completed_at) {
                    user.profile_completed_at = new Date();
                }

                const savedUser = await manager.save(User, user);
                await this.upsertSelfPassenger(manager, savedUser);

                if (!wasCompleted) {
                    await this.emitProfileCompletedEvent(manager, savedUser, input.correlationId);
                }

                return savedUser;
            });

            return this.mapper.toDto(updatedUser);
        } catch (err) {
            this.mapper.handleUniqueConstraintError(err);
        }
    }

    private async ensureUniqueContacts(userId: string, phone: string, nationalId: string) {
        const phoneOwner = await this.usersService.findByPhone(phone);
        if (phoneOwner && phoneOwner.id !== userId) {
            this.validator.throwRpc(
                GrpcStatus.ALREADY_EXISTS,
                ErrorCode.AUTH_PHONE_TAKEN,
                'This mobile number is already linked to another account.',
            );
        }

        const nidOwner = await this.usersService.findByNationalId(nationalId);
        if (nidOwner && nidOwner.id !== userId) {
            this.validator.throwRpc(
                GrpcStatus.ALREADY_EXISTS,
                ErrorCode.AUTH_NATIONAL_ID_TAKEN,
                'This National ID is already linked to another account.',
            );
        }
    }

    private async upsertSelfPassenger(manager: EntityManager, user: User) {
        const existingSelf = await manager.findOne(SavedPassenger, {
            where: { user_id: user.id, is_self: true },
        });

        if (existingSelf) {
            if (existingSelf.is_locked && !existingSelf.national_id_hash.equals(user.national_id_hash!)) {
                this.validator.throwRpc(
                    GrpcStatus.FAILED_PRECONDITION,
                    ErrorCode.NATIONAL_ID_IMMUTABLE,
                    'National ID cannot be changed after a ticket has been issued for this passenger.',
                );
            }
            existingSelf.first_name = user.first_name;
            existingSelf.last_name = user.last_name;
            existingSelf.national_id_enc = user.national_id_enc!;
            existingSelf.national_id_hash = user.national_id_hash!;
            await manager.save(SavedPassenger, existingSelf);
            return;
        }

        const selfPassenger = manager.create(SavedPassenger, {
            user_id: user.id,
            first_name: user.first_name,
            last_name: user.last_name,
            national_id_enc: user.national_id_enc!,
            national_id_hash: user.national_id_hash!,
            is_self: true,
            is_locked: false,
        });
        await manager.save(SavedPassenger, selfPassenger);
    }

    private async emitProfileCompletedEvent(manager: EntityManager, user: User, correlationId?: string) {
        await this.outboxService.emit(manager, {
            eventType: 'user.profile.completed',
            eventVersion: 1,
            routingKey: 'identity.profile.completed',
            aggregateType: 'user',
            aggregateId: user.id,
            payload: {
                userId: user.id,
                email: user.email,
                firstName: user.first_name,
                lastName: user.last_name,
                locale: user.locale,
                completedAt: user.profile_completed_at?.toISOString(),
            },
            headers: { correlationId: correlationId || crypto.randomUUID() },
        });
    }
}