import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { status } from '@grpc/grpc-js';
import * as crypto from 'crypto';
import { DataSource, IsNull } from 'typeorm';
import { ErrorCode } from '@app/common';
import { UsersService } from '../../users/users.service';
import { User } from '../../users/entities/user.entity';
import { VerificationCode } from '../../users/entities/verification-code.entity';
import {
    VerificationChannel,
    VerificationPurpose,
    UserStatus,
} from '../../../enums/identity.enum';
import { OtpService } from '../services/otp.service';
import { TokenService } from '../services/token.service';
import { SessionService } from '../services/session.service';
import { VerifySignUpDto } from '../dtos/verify-signup.dto';
import { AuthResponseDto } from '../dtos/auth-response.dto';

const MAX_ATTEMPTS = 5;

@Injectable()
export class VerifySignUpUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly usersService: UsersService,
        private readonly otpService: OtpService,
        private readonly tokenService: TokenService,
        private readonly sessionService: SessionService,
    ) { }

    private fail(code: ErrorCode, grpc: status = status.INVALID_ARGUMENT): never {
        throw new RpcException({ code: grpc, message: JSON.stringify({ code }) });
    }

    async execute(dto: VerifySignUpDto): Promise<AuthResponseDto> {
        const user = await this.usersService.findByEmail(dto.email);
        if (!user) this.fail(ErrorCode.AUTH_CODE_INVALID);

        if (user.status === UserStatus.SUSPENDED) {
            this.fail(ErrorCode.AUTH_ACCOUNT_SUSPENDED, status.PERMISSION_DENIED);
        }

        if (user.email_verified_at) {
            this.fail(ErrorCode.AUTH_ALREADY_VERIFIED, status.FAILED_PRECONDITION);
        }

        const repo = this.dataSource.getRepository(VerificationCode);

        const record = await repo.findOne({
            where: {
                user_id: user.id,
                channel: VerificationChannel.EMAIL,
                purpose: VerificationPurpose.SIGNUP,
                consumed_at: IsNull(),
            },
            order: { created_at: 'DESC' },
        });

        if (!record || record.expires_at.getTime() < Date.now()) {
            this.fail(ErrorCode.AUTH_CODE_EXPIRED);
        }
        if (record.attempts >= MAX_ATTEMPTS) {
            this.fail(ErrorCode.AUTH_TOO_MANY_ATTEMPTS, status.RESOURCE_EXHAUSTED);
        }

        const given = Buffer.from(this.otpService.hashOtp(dto.code));
        const stored = Buffer.from(record.code_hash);
        const valid = given.length === stored.length && crypto.timingSafeEqual(given, stored);

        if (!valid) {
            await repo.increment({ id: record.id }, 'attempts', 1);
            this.fail(ErrorCode.AUTH_CODE_INVALID);
        }

        const session = await this.dataSource.transaction(async (manager) => {
            await manager.update(VerificationCode, { id: record.id }, { consumed_at: new Date() });
            await manager.update(
                User,
                { id: user.id },
                { email_verified_at: new Date(), status: UserStatus.ACTIVE },
            );
            return this.sessionService.createSession(user.id, manager);
        });

        const { accessToken } = await this.tokenService.generateAccessToken(
            user.id,
            user.email,
            user.role,
        );

        return {
            id: user.id,
            email: user.email,
            accessToken,
            refreshToken: session.refreshToken,
        };
    }
}