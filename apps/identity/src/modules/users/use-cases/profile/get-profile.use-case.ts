import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode } from '@app/common';
import { User } from '../../entities/user.entity';
import { EgyptianIdentityValidator } from '../../validators/egyptian-identity.validator';
import { ProfileMapper } from './profile.mapper';

@Injectable()
export class GetProfileUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly validator: EgyptianIdentityValidator,
        private readonly mapper: ProfileMapper,
    ) { }

    async execute(userId: string) {
        const user = await this.dataSource.getRepository(User).findOne({
            where: { id: userId },
        });
        if (!user) {
            this.validator.throwRpc(GrpcStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'User not found.');
        }
        return this.mapper.toDto(user);
    }
}