import { DataSource, IsNull } from 'typeorm';
import { OutboxService } from 'libs/outbox/src/services/outbox.service';
import { ForgotPasswordUseCase } from './forgot-password.use-case';
import { UsersService } from '../../users/users.service';
import { OtpService } from '../services/otp.service';
import { User } from '../../users/entities/user.entity';
import { VerificationCode } from '../../users/entities/verification-code.entity';
import {
    VerificationChannel,
    VerificationPurpose,
    UserStatus,
} from '../../../enums/identity.enum';

describe('ForgotPasswordUseCase', () => {
    let useCase: ForgotPasswordUseCase;
    let codeRepo: { findOne: jest.Mock };
    let dataSource: { getRepository: jest.Mock; transaction: jest.Mock };
    let usersService: jest.Mocked<UsersService>;
    let otpService: jest.Mocked<OtpService>;
    let outboxService: jest.Mocked<OutboxService>;
    let manager: { update: jest.Mock; create: jest.Mock; save: jest.Mock };

    const VALID_DTO = {
        email: 'yousef@example.com',
    };

    const makeUser = (overrides = {}): User =>
        ({
            id: 'user-1',
            email: 'yousef@example.com',
            first_name: 'Yousef',
            status: UserStatus.ACTIVE,
            ...overrides,
        }) as unknown as User;

    beforeEach(() => {
        codeRepo = {
            findOne: jest.fn().mockResolvedValue(null),
        };

        manager = {
            update: jest.fn().mockResolvedValue(undefined),
            create: jest.fn().mockImplementation((_, data) => ({ id: 'code-new', ...data })),
            save: jest.fn().mockImplementation((_, entity) => Promise.resolve(entity)),
        };

        dataSource = {
            getRepository: jest.fn().mockReturnValue(codeRepo),
            transaction: jest.fn().mockImplementation((cb) => cb(manager)),
        };

        usersService = {
            findByEmail: jest.fn().mockResolvedValue(makeUser()),
        } as any;

        otpService = {
            generateOtp: jest.fn().mockReturnValue('789012'),
            hashOtp: jest.fn().mockReturnValue('hashed-789012'),
        } as any;

        outboxService = {
            emit: jest.fn().mockResolvedValue(undefined),
        } as any;

        useCase = new ForgotPasswordUseCase(
            dataSource as unknown as DataSource,
            usersService,
            otpService,
            outboxService,
        );
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    it('should invalidate old codes, save new OTP with 15-min TTL, emit outbox event, and return { accepted: true }', async () => {
        const beforeMs = Date.now();
        const result = await useCase.execute(VALID_DTO, 'corr-forgot-1');
        const afterMs = Date.now();

        expect(usersService.findByEmail).toHaveBeenCalledWith(VALID_DTO.email);
        expect(codeRepo.findOne).toHaveBeenCalledWith({
            where: {
                user_id: 'user-1',
                channel: VerificationChannel.EMAIL,
                purpose: VerificationPurpose.PASSWORD_RESET,
            },
            order: { created_at: 'DESC' },
        });

        expect(otpService.generateOtp).toHaveBeenCalledWith(6);
        expect(otpService.hashOtp).toHaveBeenCalledWith('789012');

        expect(manager.update).toHaveBeenCalledWith(
            VerificationCode,
            {
                user_id: 'user-1',
                purpose: VerificationPurpose.PASSWORD_RESET,
                consumed_at: IsNull(),
            },
            { consumed_at: expect.any(Date) },
        );

        expect(manager.create).toHaveBeenCalledWith(
            VerificationCode,
            expect.objectContaining({
                user_id: 'user-1',
                channel: VerificationChannel.EMAIL,
                purpose: VerificationPurpose.PASSWORD_RESET,
                code_hash: 'hashed-789012',
                expires_at: expect.any(Date),
            }),
        );

        const createdArg = manager.create.mock.calls[0][1];
        expect(createdArg.expires_at.getTime()).toBeGreaterThanOrEqual(beforeMs + 15 * 60 * 1000);
        expect(createdArg.expires_at.getTime()).toBeLessThanOrEqual(afterMs + 15 * 60 * 1000);
        expect(manager.save).toHaveBeenCalledWith(VerificationCode, expect.objectContaining({ id: 'code-new' }));

        expect(outboxService.emit).toHaveBeenCalledWith(manager, {
            eventType: 'password.reset.requested',
            eventVersion: 1,
            routingKey: 'identity.password.reset.requested',
            aggregateType: 'user',
            aggregateId: 'user-1',
            payload: {
                userId: 'user-1',
                email: 'yousef@example.com',
                firstName: 'Yousef',
                code: '789012',
            },
            headers: { correlationId: 'corr-forgot-1' },
        });

        expect(result).toEqual({ accepted: true });
    });

    it('should generate a random UUID correlationId when omitted', async () => {
        await useCase.execute(VALID_DTO);

        const emitPayload = outboxService.emit.mock.calls[0][1];
        expect(emitPayload.headers?.correlationId).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
        );
    });

    it('should silently return { accepted: true } without generating OTP when user email is not found', async () => {
        usersService.findByEmail.mockResolvedValue(null);

        const result = await useCase.execute(VALID_DTO);

        expect(result).toEqual({ accepted: true });
        expect(codeRepo.findOne).not.toHaveBeenCalled();
        expect(otpService.generateOtp).not.toHaveBeenCalled();
        expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('should silently return { accepted: true } without generating OTP when user account is SUSPENDED', async () => {
        usersService.findByEmail.mockResolvedValue(makeUser({ status: UserStatus.SUSPENDED }));

        const result = await useCase.execute(VALID_DTO);

        expect(result).toEqual({ accepted: true });
        expect(codeRepo.findOne).not.toHaveBeenCalled();
        expect(otpService.generateOtp).not.toHaveBeenCalled();
        expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('should silently return { accepted: true } when called within the 60-second resend cooldown', async () => {
        codeRepo.findOne.mockResolvedValue({
            id: 'code-recent',
            created_at: new Date(Date.now() - 30 * 1000),
        } as VerificationCode);

        const result = await useCase.execute(VALID_DTO);

        expect(result).toEqual({ accepted: true });
        expect(otpService.generateOtp).not.toHaveBeenCalled();
        expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('should proceed normally when last reset code is older than the 60-second cooldown', async () => {
        codeRepo.findOne.mockResolvedValue({
            id: 'code-old',
            created_at: new Date(Date.now() - 65 * 1000),
        } as VerificationCode);

        const result = await useCase.execute(VALID_DTO);

        expect(result).toEqual({ accepted: true });
        expect(otpService.generateOtp).toHaveBeenCalledTimes(1);
        expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    });
});