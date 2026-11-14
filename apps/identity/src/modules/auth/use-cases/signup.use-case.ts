import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { status } from '@grpc/grpc-js';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { DataSource } from 'typeorm';
import { ErrorCode } from '@app/common';
import { UsersService } from '../../users/users.service';
import { OtpService } from '../services/otp.service';
import { SignUpDto, SignUpResponseDto } from '../dtos/signup.dto';
import { VerificationCode } from '../../users/entities/verification-code.entity';
import { VerificationChannel, VerificationPurpose } from '../../../enums/identity.enum';
import { OutboxService } from 'libs/outbox/src/services/outbox.service';

@Injectable()
export class SignUpUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly usersService: UsersService,
        private readonly otpService: OtpService,
        private readonly outboxService: OutboxService,
    ) { }

    async execute(dto: SignUpDto, correlationId?: string): Promise<SignUpResponseDto> {
        if (await this.usersService.findByEmail(dto.email)) {
            throw new RpcException({
                code: status.ALREADY_EXISTS,
                message: JSON.stringify({ code: ErrorCode.AUTH_EMAIL_TAKEN }),
            });
        }
        if (await this.usersService.findByPhone(dto.phone)) {
            throw new RpcException({
                code: status.ALREADY_EXISTS,
                message: JSON.stringify({ code: ErrorCode.AUTH_PHONE_TAKEN }),
            });
        }
        if (await this.usersService.findByNationalId(dto.nationalId)) {
            throw new RpcException({
                code: status.ALREADY_EXISTS,
                message: JSON.stringify({ code: ErrorCode.AUTH_NATIONAL_ID_TAKEN }),
            });
        }

        const passwordHash = await bcrypt.hash(dto.password, 10);
        const rawOtp = this.otpService.generateOtp(6);
        const otpHash = this.otpService.hashOtp(rawOtp);

        const createdUser = await this.dataSource.transaction(async (manager) => {
            const user = await this.usersService.createWithManager(manager, {
                email: dto.email,
                phone: dto.phone,
                first_name: dto.first_name,
                last_name: dto.last_name,
                passwordHash,
                nationalId: dto.nationalId,
            });

            await manager.save(
                VerificationCode,
                manager.create(VerificationCode, {
                    user_id: user.id,
                    channel: VerificationChannel.EMAIL,
                    purpose: VerificationPurpose.SIGNUP,
                    code_hash: otpHash,
                    expires_at: new Date(Date.now() + 15 * 60 * 1000),
                }),
            );

            await this.outboxService.emit(manager, {
                eventType: 'user.registered',
                eventVersion: 1,
                routingKey: 'identity.user.registered',
                aggregateType: 'user',
                aggregateId: user.id,
                payload: {
                    userId: user.id,
                    email: user.email,
                    phone: user.phone,
                    firstName: dto.first_name,
                    lastName: dto.last_name,
                    code: rawOtp,
                },
                headers: { correlationId: correlationId || crypto.randomUUID() },
            });

            return user;
        });

        return {
            id: createdUser.id,
            email: createdUser.email,
            verificationRequired: true,
        };
    }
}