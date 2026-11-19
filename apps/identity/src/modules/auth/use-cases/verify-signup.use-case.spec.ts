import { DataSource, IsNull } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode } from '@app/common';
import { VerifySignUpUseCase } from './verify-signup.use-case';
import { UsersService } from '../../users/users.service';
import { OtpService } from '../services/otp.service';
import { TokenService } from '../services/token.service';
import { SessionService } from '../services/session.service';
import { User } from '../../users/entities/user.entity';
import { VerificationCode } from '../../users/entities/verification-code.entity';
import {
    VerificationChannel,
    VerificationPurpose,
    UserStatus,
    UserRole,
} from '../../../enums/identity.enum';

describe('VerifySignUpUseCase', () => {
    let useCase: VerifySignUpUseCase;
    let codeRepo: { findOne: jest.Mock; increment: jest.Mock };
    let dataSource: { getRepository: jest.Mock; transaction: jest.Mock };
    let usersService: jest.Mocked<UsersService>;
    let otpService: jest.Mocked<OtpService>;
    let tokenService: jest.Mocked<TokenService>;
    let sessionService: jest.Mocked<SessionService>;
    let manager: { update: jest.Mock };

    const VALID_DTO = {
        email: 'yousef@example.com',
        code: '123456',
    };

    const makeUser = (overrides = {}): User =>
        ({
            id: 'user-1',
            email: 'yousef@example.com',
            status: UserStatus.PENDING,
            role: UserRole.TRAVELLER,
            email_verified_at: null,
            ...overrides,
        }) as unknown as User;

    const makeCodeRecord = (overrides = {}): VerificationCode =>
        ({
            id: 'code-1',
            user_id: 'user-1',
            channel: VerificationChannel.EMAIL,
            purpose: VerificationPurpose.SIGNUP,
            code_hash: 'hashed-123456',
            attempts: 0,
            expires_at: new Date(Date.now() + 10 * 60 * 1000),
            consumed_at: null,
            ...overrides,
        }) as unknown as VerificationCode;

    beforeEach(() => {
        codeRepo = {
            findOne: jest.fn().mockResolvedValue(makeCodeRecord()),
            increment: jest.fn().mockResolvedValue(undefined),
        };

        manager = {
            update: jest.fn().mockResolvedValue(undefined),
        };

        dataSource = {
            getRepository: jest.fn().mockReturnValue(codeRepo),
            transaction: jest.fn().mockImplementation((cb) => cb(manager)),
        };

        usersService = {
            findByEmail: jest.fn().mockResolvedValue(makeUser()),
        } as any;

        otpService = {
            hashOtp: jest.fn().mockReturnValue('hashed-123456'),
        } as any;

        tokenService = {
            generateAccessToken: jest.fn().mockResolvedValue({ accessToken: 'jwt-access-token' }),
        } as any;

        sessionService = {
            createSession: jest.fn().mockResolvedValue({ refreshToken: 'opaque-refresh-token' }),
        } as any;

        useCase = new VerifySignUpUseCase(
            dataSource as unknown as DataSource,
            usersService,
            otpService,
            tokenService,
            sessionService,
        );
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    const expectRpcFail = async (
        fn: () => Promise<unknown>,
        expectedCode: ErrorCode,
        expectedGrpc: GrpcStatus = GrpcStatus.INVALID_ARGUMENT,
    ) => {
        try {
            await fn();
            fail(`Expected RpcException with ${expectedCode}`);
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const errorObj = err.getError();
            expect(errorObj.code).toBe(expectedGrpc);
            expect(JSON.parse(errorObj.message)).toEqual({ code: expectedCode });
        }
    };

    it('should verify signup OTP, activate user, consume code, create session, and return tokens', async () => {
        const result = await useCase.execute(VALID_DTO);

        expect(codeRepo.findOne).toHaveBeenCalledWith({
            where: {
                user_id: 'user-1',
                channel: VerificationChannel.EMAIL,
                purpose: VerificationPurpose.SIGNUP,
                consumed_at: IsNull(),
            },
            order: { created_at: 'DESC' },
        });

        expect(manager.update).toHaveBeenCalledWith(
            VerificationCode,
            { id: 'code-1' },
            { consumed_at: expect.any(Date) },
        );
        expect(manager.update).toHaveBeenCalledWith(
            User,
            { id: 'user-1' },
            { email_verified_at: expect.any(Date), status: UserStatus.ACTIVE },
        );
        expect(sessionService.createSession).toHaveBeenCalledWith('user-1', manager);
        expect(tokenService.generateAccessToken).toHaveBeenCalledWith(
            'user-1',
            'yousef@example.com',
            UserRole.TRAVELLER,
        );

        expect(result).toEqual({
            id: 'user-1',
            email: 'yousef@example.com',
            accessToken: 'jwt-access-token',
            refreshToken: 'opaque-refresh-token',
        });
    });

    it('should throw AUTH_CODE_INVALID when user email does not exist', async () => {
        usersService.findByEmail.mockResolvedValue(null);

        await expectRpcFail(
            () => useCase.execute(VALID_DTO),
            ErrorCode.AUTH_CODE_INVALID,
            GrpcStatus.INVALID_ARGUMENT,
        );
        expect(codeRepo.findOne).not.toHaveBeenCalled();
    });

    it('should throw AUTH_ACCOUNT_SUSPENDED when user account is suspended', async () => {
        usersService.findByEmail.mockResolvedValue(makeUser({ status: UserStatus.SUSPENDED }));

        await expectRpcFail(
            () => useCase.execute(VALID_DTO),
            ErrorCode.AUTH_ACCOUNT_SUSPENDED,
            GrpcStatus.PERMISSION_DENIED,
        );
    });

    it('should throw AUTH_ALREADY_VERIFIED when email is already verified', async () => {
        usersService.findByEmail.mockResolvedValue(
            makeUser({ email_verified_at: new Date('2026-11-10T10:00:00Z') }),
        );

        await expectRpcFail(
            () => useCase.execute(VALID_DTO),
            ErrorCode.AUTH_ALREADY_VERIFIED,
            GrpcStatus.FAILED_PRECONDITION,
        );
    });

    it('should throw AUTH_CODE_EXPIRED when no active verification code exists or it has expired', async () => {
        codeRepo.findOne.mockResolvedValueOnce(null);
        await expectRpcFail(() => useCase.execute(VALID_DTO), ErrorCode.AUTH_CODE_EXPIRED);

        codeRepo.findOne.mockResolvedValueOnce(
            makeCodeRecord({ expires_at: new Date(Date.now() - 1000) }),
        );
        await expectRpcFail(() => useCase.execute(VALID_DTO), ErrorCode.AUTH_CODE_EXPIRED);
    });

    it('should throw AUTH_TOO_MANY_ATTEMPTS when attempts reach MAX_ATTEMPTS (5)', async () => {
        codeRepo.findOne.mockResolvedValue(makeCodeRecord({ attempts: 5 }));

        await expectRpcFail(
            () => useCase.execute(VALID_DTO),
            ErrorCode.AUTH_TOO_MANY_ATTEMPTS,
            GrpcStatus.RESOURCE_EXHAUSTED,
        );
        expect(codeRepo.increment).not.toHaveBeenCalled();
    });

    it('should increment attempts and throw AUTH_CODE_INVALID when OTP hash does not match', async () => {
        otpService.hashOtp.mockReturnValue('wrong-hash-val');

        await expectRpcFail(
            () => useCase.execute({ email: 'yousef@example.com', code: '999999' }),
            ErrorCode.AUTH_CODE_INVALID,
            GrpcStatus.INVALID_ARGUMENT,
        );

        expect(codeRepo.increment).toHaveBeenCalledWith({ id: 'code-1' }, 'attempts', 1);
        expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('should handle hash length mismatch safely without throwing RangeError from timingSafeEqual', async () => {
        otpService.hashOtp.mockReturnValue('short');

        await expectRpcFail(
            () => useCase.execute(VALID_DTO),
            ErrorCode.AUTH_CODE_INVALID,
            GrpcStatus.INVALID_ARGUMENT,
        );

        expect(codeRepo.increment).toHaveBeenCalledWith({ id: 'code-1' }, 'attempts', 1);
    });
});