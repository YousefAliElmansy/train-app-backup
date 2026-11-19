import * as bcrypt from 'bcrypt';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode } from '@app/common';
import { SigninUseCase } from './signin.use-case';
import { UsersService } from '../../users/users.service';
import { TokenService } from '../services/token.service';
import { SessionService } from '../services/session.service';
import { User } from '../../users/entities/user.entity';
import { UserStatus, UserRole } from '../../../enums/identity.enum';

jest.mock('bcrypt', () => ({
    hashSync: jest.fn().mockReturnValue('dummy-bcrypt-hash'),
    compare: jest.fn(),
}));

describe('SigninUseCase', () => {
    let useCase: SigninUseCase;
    let usersService: jest.Mocked<UsersService>;
    let tokenService: jest.Mocked<TokenService>;
    let sessionService: jest.Mocked<SessionService>;

    const VALID_DTO = {
        email: 'yousef@example.com',
        password: 'StrongPassword123!',
    };

    const makeUser = (overrides = {}): User =>
        ({
            id: 'user-1',
            email: 'yousef@example.com',
            password_hash: 'stored-bcrypt-hash',
            status: UserStatus.ACTIVE,
            role: UserRole.TRAVELLER,
            email_verified_at: new Date('2026-11-15T10:00:00.000Z'),
            ...overrides,
        }) as unknown as User;

    beforeEach(() => {
        usersService = {
            findByEmail: jest.fn().mockResolvedValue(makeUser()),
        } as any;

        tokenService = {
            generateAccessToken: jest.fn().mockResolvedValue({ accessToken: 'jwt-access-token' }),
        } as any;

        sessionService = {
            createSession: jest.fn().mockResolvedValue({ refreshToken: 'opaque-refresh-token' }),
        } as any;

        (bcrypt.compare as jest.Mock).mockResolvedValue(true);

        useCase = new SigninUseCase(usersService, tokenService, sessionService);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    const expectRpcFail = async (
        fn: () => Promise<unknown>,
        expectedCode: ErrorCode,
        expectedGrpc: GrpcStatus,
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

    it('should authenticate verified active user, create session, and return access & refresh tokens', async () => {
        const result = await useCase.execute(VALID_DTO);

        expect(usersService.findByEmail).toHaveBeenCalledWith(VALID_DTO.email);
        expect(bcrypt.compare).toHaveBeenCalledWith(VALID_DTO.password, 'stored-bcrypt-hash');
        expect(sessionService.createSession).toHaveBeenCalledWith('user-1');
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

    it('should perform dummy bcrypt compare and throw AUTH_INVALID_CREDENTIALS when user is not found', async () => {
        usersService.findByEmail.mockResolvedValue(null);

        await expectRpcFail(
            () => useCase.execute(VALID_DTO),
            ErrorCode.AUTH_INVALID_CREDENTIALS,
            GrpcStatus.UNAUTHENTICATED,
        );

        expect(bcrypt.compare).toHaveBeenCalledWith(VALID_DTO.password, 'dummy-bcrypt-hash');
        expect(sessionService.createSession).not.toHaveBeenCalled();
        expect(tokenService.generateAccessToken).not.toHaveBeenCalled();
    });

    it('should throw AUTH_INVALID_CREDENTIALS when password does not match', async () => {
        (bcrypt.compare as jest.Mock).mockResolvedValue(false);

        await expectRpcFail(
            () => useCase.execute(VALID_DTO),
            ErrorCode.AUTH_INVALID_CREDENTIALS,
            GrpcStatus.UNAUTHENTICATED,
        );

        expect(sessionService.createSession).not.toHaveBeenCalled();
        expect(tokenService.generateAccessToken).not.toHaveBeenCalled();
    });

    it('should throw AUTH_ACCOUNT_NOT_VERIFIED when email_verified_at is null', async () => {
        usersService.findByEmail.mockResolvedValue(makeUser({ email_verified_at: null }));

        await expectRpcFail(
            () => useCase.execute(VALID_DTO),
            ErrorCode.AUTH_ACCOUNT_NOT_VERIFIED,
            GrpcStatus.PERMISSION_DENIED,
        );

        expect(sessionService.createSession).not.toHaveBeenCalled();
    });

    it('should throw AUTH_ACCOUNT_SUSPENDED when user status is SUSPENDED', async () => {
        usersService.findByEmail.mockResolvedValue(makeUser({ status: UserStatus.SUSPENDED }));

        await expectRpcFail(
            () => useCase.execute(VALID_DTO),
            ErrorCode.AUTH_ACCOUNT_SUSPENDED,
            GrpcStatus.PERMISSION_DENIED,
        );

        expect(sessionService.createSession).not.toHaveBeenCalled();
    });
});