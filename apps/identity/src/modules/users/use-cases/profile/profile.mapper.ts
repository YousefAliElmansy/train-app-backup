import { Injectable } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode } from '@app/common';
import { User } from '../../entities/user.entity';
import { UsersService } from '../../users.service';
import { EgyptianIdentityValidator } from '../../validators/egyptian-identity.validator';
import { UserStatus } from '../../../../enums/identity.enum';

@Injectable()
export class ProfileMapper {
    constructor(
        private readonly usersService: UsersService,
        private readonly validator: EgyptianIdentityValidator,
    ) { }

    toDto(user: User) {
        const isCompleted = Boolean(user.national_id_hash && user.phone);
        const isBookable = isCompleted && user.status !== UserStatus.SUSPENDED;

        return {
            id: user.id,
            email: user.email,
            firstName: user.first_name,
            lastName: user.last_name,
            phone: user.phone || '',
            maskedNationalId: this.maskNationalId(user.national_id_enc),
            isProfileCompleted: isCompleted,
            isBookable,
            status: user.status,
            role: user.role,
        };
    }

    private maskNationalId(encrypted?: Buffer | null): string {
        if (!encrypted) return '';
        try {
            const plain = this.usersService.decryptNationalId(encrypted);
            return `${plain.slice(0, 2)}**********${plain.slice(-2)}`;
        } catch {
            return '**************';
        }
    }

    handleUniqueConstraintError(err: unknown): never {
        if (err instanceof QueryFailedError && (err as any).code === '23505') {
            const detail: string = (err as any).detail || '';
            if (detail.includes('phone')) {
                this.validator.throwRpc(
                    GrpcStatus.ALREADY_EXISTS,
                    ErrorCode.AUTH_PHONE_TAKEN,
                    'This mobile number is already linked to another account.',
                );
            }
            this.validator.throwRpc(
                GrpcStatus.ALREADY_EXISTS,
                ErrorCode.AUTH_NATIONAL_ID_TAKEN,
                'This National ID is already linked to another account.',
            );
        }
        throw err;
    }
}