import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { status } from '@grpc/grpc-js';
import * as bcrypt from 'bcrypt';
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
import { SessionService } from '../services/session.service';
import { ResetPasswordDto, ResetPasswordResponseDto } from '../dtos/reset-password.dto';

const MAX_ATTEMPTS = 5;

@Injectable()
export class ResetPasswordUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly usersService: UsersService,
        private readonly otpService: OtpService,
        private readonly sessionService: SessionService,
    ) { }

    private fail(code: ErrorCode, grpc: status = status.INVALID_ARGUMENT): never {
        throw new RpcException({ code: grpc, message: JSON.stringify({ code }) });
    }

    async execute(dto: ResetPasswordDto): Promise<ResetPasswordResponseDto> {
        const user = await this.usersService.findByEmail(dto.email);
        if (!user) this.fail(ErrorCode.AUTH_CODE_INVALID);

        if (user.status === UserStatus.SUSPENDED) {
            this.fail(ErrorCode.AUTH_ACCOUNT_SUSPENDED, status.PERMISSION_DENIED);
        }

        const repo = this.dataSource.getRepository(VerificationCode);

        const record = await repo.findOne({
            where: {
                user_id: user.id,
                channel: VerificationChannel.EMAIL,
                purpose: VerificationPurpose.PASSWORD_RESET,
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

        const passwordHash = await bcrypt.hash(dto.newPassword, 10);

        await this.dataSource.transaction(async (manager) => {
            await manager.update(VerificationCode, { id: record.id }, { consumed_at: new Date() });
            await manager.update(User, { id: user.id }, { password_hash: passwordHash });
            await this.sessionService.revokeAllForUser(user.id, manager);
        });

        return { success: true };
    }
}