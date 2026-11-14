import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';
import { DataSource, IsNull } from 'typeorm';
import { UsersService } from '../../users/users.service';
import { VerificationCode } from '../../users/entities/verification-code.entity';
import {
    VerificationChannel,
    VerificationPurpose,
    UserStatus,
} from '../../../enums/identity.enum';
import { OtpService } from '../services/otp.service';
import { OutboxService } from 'libs/outbox/src/services/outbox.service';
import { ForgotPasswordDto, ForgotPasswordResponseDto } from '../dtos/forgot-password.dto';

const OTP_TTL_MS = 15 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;

@Injectable()
export class ForgotPasswordUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly usersService: UsersService,
        private readonly otpService: OtpService,
        private readonly outboxService: OutboxService,
    ) { }

    async execute(dto: ForgotPasswordDto, correlationId?: string): Promise<ForgotPasswordResponseDto> {
        const response: ForgotPasswordResponseDto = { accepted: true };

        const user = await this.usersService.findByEmail(dto.email);
        if (!user || user.status === UserStatus.SUSPENDED) return response;

        const repo = this.dataSource.getRepository(VerificationCode);

        const last = await repo.findOne({
            where: {
                user_id: user.id,
                channel: VerificationChannel.EMAIL,
                purpose: VerificationPurpose.PASSWORD_RESET,
            },
            order: { created_at: 'DESC' },
        });
        if (last && Date.now() - last.created_at.getTime() < RESEND_COOLDOWN_MS) {
            return response;
        }

        const rawOtp = this.otpService.generateOtp(6);
        const otpHash = this.otpService.hashOtp(rawOtp);

        await this.dataSource.transaction(async (manager) => {
            await manager.update(
                VerificationCode,
                {
                    user_id: user.id,
                    purpose: VerificationPurpose.PASSWORD_RESET,
                    consumed_at: IsNull(),
                },
                { consumed_at: new Date() },
            );

            await manager.save(
                VerificationCode,
                manager.create(VerificationCode, {
                    user_id: user.id,
                    channel: VerificationChannel.EMAIL,
                    purpose: VerificationPurpose.PASSWORD_RESET,
                    code_hash: otpHash,
                    expires_at: new Date(Date.now() + OTP_TTL_MS),
                }),
            );

            await this.outboxService.emit(manager, {
                eventType: 'password.reset.requested',
                eventVersion: 1,
                routingKey: 'identity.password.reset.requested',
                aggregateType: 'user',
                aggregateId: user.id,
                payload: {
                    userId: user.id,
                    email: user.email,
                    firstName: user.first_name,
                    code: rawOtp,
                },
                headers: { correlationId: correlationId || crypto.randomUUID() },
            });
        });

        return response;
    }
}