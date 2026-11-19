import { Injectable } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode } from '@app/common';
import { SavedPassenger } from '../../entities/saved-passenger.entity';
import { UsersService } from '../../users.service';
import { EgyptianIdentityValidator } from '../../validators/egyptian-identity.validator';

@Injectable()
export class SavedPassengerMapper {
    constructor(
        private readonly usersService: UsersService,
        private readonly validator: EgyptianIdentityValidator,
    ) { }

    toDto(p: SavedPassenger) {
        let maskedNationalId = '**************';
        try {
            const plain = this.usersService.decryptNationalId(p.national_id_enc);
            maskedNationalId = `${plain.slice(0, 2)}**********${plain.slice(-2)}`;
        } catch {
            // fallback to full mask
        }

        return {
            id: p.id,
            firstName: p.first_name,
            lastName: p.last_name,
            maskedNationalId,
            isSelf: p.is_self,
            isLocked: p.is_locked,
        };
    }

    handleUniqueConstraintError(err: unknown): never {
        if (err instanceof QueryFailedError && (err as any).code === '23505') {
            this.validator.throwRpc(
                GrpcStatus.ALREADY_EXISTS,
                ErrorCode.PASSENGER_NATIONAL_ID_DUPLICATE,
                'This National ID is already in your saved passengers list.',
            );
        }
        throw err;
    }
}