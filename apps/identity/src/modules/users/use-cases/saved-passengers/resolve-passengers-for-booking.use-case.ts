import { Injectable } from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode } from '@app/common';
import { User } from '../../entities/user.entity';
import { SavedPassenger } from '../../entities/saved-passenger.entity';
import { UsersService } from '../../users.service';
import { EgyptianIdentityValidator } from '../../validators/egyptian-identity.validator';

@Injectable()
export class ResolvePassengersForBookingUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly usersService: UsersService,
        private readonly validator: EgyptianIdentityValidator,
    ) { }

    async execute(userId: string, passengerIds: string[]) {
        if (!passengerIds || passengerIds.length < 1 || passengerIds.length > 4) {
            this.validator.throwRpc(
                GrpcStatus.INVALID_ARGUMENT,
                ErrorCode.INVALID_PASSENGER_COUNT,
                'Booking requires between 1 and 4 distinct passengers.',
            );
        }

        const uniqueIds = Array.from(new Set(passengerIds));
        if (uniqueIds.length !== passengerIds.length) {
            this.validator.throwRpc(
                GrpcStatus.INVALID_ARGUMENT,
                ErrorCode.DUPLICATE_PASSENGER,
                'Duplicate saved passenger IDs are not allowed.',
            );
        }

        const user = await this.dataSource.getRepository(User).findOne({
            where: { id: userId },
        });
        if (!user) {
            this.validator.throwRpc(GrpcStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Traveller not found.');
        }

        const isBookable = Boolean(
            user.status === 'active' &&
            user.first_name &&
            user.last_name &&
            user.phone &&
            user.national_id_enc,
        );

        if (!isBookable) {
            this.validator.throwRpc(
                GrpcStatus.FAILED_PRECONDITION,
                ErrorCode.AUTH_NOT_BOOKABLE,
                'Traveller profile must be completed before booking.',
            );
        }

        // Strict ownership query (IDOR protection: returns NOT_FOUND if any ID belongs to another user)
        const rows = await this.dataSource.getRepository(SavedPassenger).find({
            where: {
                user_id: userId,
                id: In(uniqueIds),
            },
        });

        if (rows.length !== uniqueIds.length) {
            this.validator.throwRpc(
                GrpcStatus.NOT_FOUND,
                ErrorCode.NOT_FOUND,
                'One or more saved passengers were not found.',
            );
        }

        const byId = new Map(rows.map((r) => [r.id, r]));
        const passengers = passengerIds.map((pid) => {
            const p = byId.get(pid)!;
            const plainNationalId = this.usersService.decryptNationalId(p.national_id_enc);
            const maskedNationalId = `${plainNationalId.slice(0, 2)}**********${plainNationalId.slice(-2)}`;

            return {
                id: p.id,
                firstName: p.first_name,
                lastName: p.last_name,
                nationalId: plainNationalId,
                maskedNationalId,
                isSelf: p.is_self,
            };
        });

        return {
            isBookable: true,
            passengers,
        };
    }
}