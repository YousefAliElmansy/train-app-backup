import * as bcrypt from 'bcrypt';
import { DataSource } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode } from '@app/common';
import { OutboxService } from 'libs/outbox/src/services/outbox.service';
import { SignUpUseCase } from './signup.use-case';
import { UsersService } from '../../users/users.service';
import { OtpService } from '../services/otp.service';
import { VerificationCode } from '../../users/entities/verification-code.entity';
import { VerificationChannel, VerificationPurpose } from '../../../enums/identity.enum';

jest.mock('bcrypt', () => ({
    hash: jest.fn(),
}));

describe('SignUpUseCase', () => {
    let useCase: SignUpUseCase;
    let dataSource: { transaction: jest.Mock };
    let usersService: jest.Mocked<UsersService>;
    let otpService: jest.Mocked<OtpService>;
    let outboxService: jest.Mocked<OutboxService>;
    let manager: { create: jest.Mock; save: jest.Mock };

    const VALID_DTO = {
        email: 'yousef@example.com',
        phone: '01012345678',
        first_name: 'Yousef',
        last_name: 'Elmansy',
        password: 'StrongPassword123!',
        nationalId: '29901011234567',
    };

    beforeEach(() => {
        manager = {
            create: jest.fn().mockImplementation((_, data) => ({ id: 'code-1', ...data })),
            save: jest.fn().mockImplementation((_, entity) => Promise.resolve(entity)),
        };

        dataSource = {
            transaction: jest.fn().mockImplementation((cb) => cb(manager)),
        };

        usersService = {
            findByEmail: jest.fn().mockResolvedValue(null),
            findByPhone: jest.fn().mockResolvedValue(null),
            findByNationalId: jest.fn().mockResolvedValue(null),
            createWithManager: jest.fn().mockResolvedValue({
                id: 'user-1',
                email: VALID_DTO.email,
                phone: VALID_DTO.phone,
            }),
        } as any;

        otpService = {
            generateOtp: jest.fn().mockReturnValue('654321'),
            hashOtp: jest.fn().mockReturnValue('hashed-654321'),
        } as any;

        outboxService = {
            emit: jest.fn().mockResolvedValue(undefined),
        } as any;

        (bcrypt.hash as jest.Mock).mockResolvedValue('bcrypt-hashed-pass');

        useCase = new SignUpUseCase(
            dataSource as unknown as DataSource,
            usersService,
            otpService,
            outboxService,
        );
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    const expectAlreadyExists = async (
        fn: () => Promise<unknown>,
        expectedCode: ErrorCode,
    ) => {
        try {
            await fn();
            fail(`Expected RpcException with ${expectedCode}`);
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const errorObj = err.getError();
            expect(errorObj.code).toBe(GrpcStatus.ALREADY_EXISTS);
            expect(JSON.parse(errorObj.message)).toEqual({ code: expectedCode });
        }
    };

    it('should register user, store hashed OTP, emit user.registered outbox event, and return response', async () => {
        const beforeMs = Date.now();
        const result = await useCase.execute(VALID_DTO, 'corr-signup-1');
        const afterMs = Date.now();

        expect(bcrypt.hash).toHaveBeenCalledWith(VALID_DTO.password, 10);
        expect(otpService.generateOtp).toHaveBeenCalledWith(6);
        expect(otpService.hashOtp).toHaveBeenCalledWith('654321');

        expect(usersService.createWithManager).toHaveBeenCalledWith(manager, {
            email: VALID_DTO.email,
            phone: VALID_DTO.phone,
            first_name: VALID_DTO.first_name,
            last_name: VALID_DTO.last_name,
            passwordHash: 'bcrypt-hashed-pass',
            nationalId: VALID_DTO.nationalId,
        });

        expect(manager.create).toHaveBeenCalledWith(
            VerificationCode,
            expect.objectContaining({
                user_id: 'user-1',
                channel: VerificationChannel.EMAIL,
                purpose: VerificationPurpose.SIGNUP,
                code_hash: 'hashed-654321',
                expires_at: expect.any(Date),
            }),
        );

        const createdOtpArg = manager.create.mock.calls[0][1];
        expect(createdOtpArg.expires_at.getTime()).toBeGreaterThanOrEqual(beforeMs + 15 * 60 * 1000);
        expect(createdOtpArg.expires_at.getTime()).toBeLessThanOrEqual(afterMs + 15 * 60 * 1000);
        expect(manager.save).toHaveBeenCalledWith(VerificationCode, expect.objectContaining({ id: 'code-1' }));

        expect(outboxService.emit).toHaveBeenCalledWith(manager, {
            eventType: 'user.registered',
            eventVersion: 1,
            routingKey: 'identity.user.registered',
            aggregateType: 'user',
            aggregateId: 'user-1',
            payload: {
                userId: 'user-1',
                email: VALID_DTO.email,
                phone: VALID_DTO.phone,
                firstName: VALID_DTO.first_name,
                lastName: VALID_DTO.last_name,
                code: '654321',
            },
            headers: { correlationId: 'corr-signup-1' },
        });

        expect(result).toEqual({
            id: 'user-1',
            email: VALID_DTO.email,
            verificationRequired: true,
        });
    });

    it('should generate a random UUID correlationId in outbox headers when omitted', async () => {
        await useCase.execute(VALID_DTO);

        const emitPayload = outboxService.emit.mock.calls[0][1];
        expect(emitPayload.headers?.correlationId).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
        );
    });

    it('should throw AUTH_EMAIL_TAKEN when email is already registered', async () => {
        usersService.findByEmail.mockResolvedValue({ id: 'existing-user' } as any);

        await expectAlreadyExists(() => useCase.execute(VALID_DTO), ErrorCode.AUTH_EMAIL_TAKEN);
        expect(usersService.findByPhone).not.toHaveBeenCalled();
        expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('should throw AUTH_PHONE_TAKEN when phone number is already registered', async () => {
        usersService.findByPhone.mockResolvedValue({ id: 'existing-user' } as any);

        await expectAlreadyExists(() => useCase.execute(VALID_DTO), ErrorCode.AUTH_PHONE_TAKEN);
        expect(usersService.findByNationalId).not.toHaveBeenCalled();
        expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('should throw AUTH_NATIONAL_ID_TAKEN when National ID is already registered', async () => {
        usersService.findByNationalId.mockResolvedValue({ id: 'existing-user' } as any);

        await expectAlreadyExists(() => useCase.execute(VALID_DTO), ErrorCode.AUTH_NATIONAL_ID_TAKEN);
        expect(dataSource.transaction).not.toHaveBeenCalled();
    });
});