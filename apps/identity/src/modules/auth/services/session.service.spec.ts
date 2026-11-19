import * as crypto from 'crypto';
import { EntityManager, IsNull, Repository } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode } from '@app/common';
import { SessionService } from './session.service';
import { RefreshSession } from '../../users/entities/refresh-session.entity';

describe('SessionService', () => {
    let service: SessionService;
    let sessionRepo: jest.Mocked<Repository<RefreshSession>>;
    let managerRepo: jest.Mocked<Repository<RefreshSession>>;
    let entityManager: jest.Mocked<EntityManager>;

    const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

    const hash = (raw: string) =>
        crypto.createHash('sha256').update(raw).digest('hex');

    const makeSession = (overrides: Partial<RefreshSession> = {}): RefreshSession =>
        ({
            id: 'sess-1',
            user_id: 'user-1',
            family_id: 'family-1',
            token_hash: hash('valid-raw-token'),
            expires_at: new Date(Date.now() + SEVEN_DAYS_MS),
            revoked_at: null,
            ...overrides,
        }) as RefreshSession;

    beforeEach(() => {
        sessionRepo = {
            create: jest.fn().mockImplementation((dto) => ({ id: 'new-sess-id', ...dto })),
            save: jest.fn().mockImplementation((entity) => Promise.resolve(entity)),
            findOne: jest.fn(),
            update: jest.fn().mockResolvedValue(undefined),
        } as any;

        managerRepo = {
            create: jest.fn().mockImplementation((dto) => ({ id: 'mgr-sess-id', ...dto })),
            save: jest.fn().mockImplementation((entity) => Promise.resolve(entity)),
            findOne: jest.fn(),
            update: jest.fn().mockResolvedValue(undefined),
        } as any;

        entityManager = {
            getRepository: jest.fn().mockReturnValue(managerRepo),
        } as any;

        service = new SessionService(sessionRepo);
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

    describe('createSession', () => {
        it('should create and save a refresh session with 7-day TTL and UUID family_id', async () => {
            const beforeMs = Date.now();
            const result = await service.createSession('user-1');
            const afterMs = Date.now();

            expect(result.refreshToken).toMatch(/^[0-9a-f]{80}$/);
            expect(sessionRepo.create).toHaveBeenCalledWith({
                user_id: 'user-1',
                family_id: expect.stringMatching(
                    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
                ),
                token_hash: hash(result.refreshToken),
                expires_at: expect.any(Date),
            });

            const createdArg = sessionRepo.create.mock.calls[0][0] as RefreshSession;
            expect(createdArg.expires_at.getTime()).toBeGreaterThanOrEqual(beforeMs + SEVEN_DAYS_MS);
            expect(createdArg.expires_at.getTime()).toBeLessThanOrEqual(afterMs + SEVEN_DAYS_MS);
            expect(sessionRepo.save).toHaveBeenCalledTimes(1);
        });

        it('should use provided EntityManager repository when manager is passed', async () => {
            const result = await service.createSession('user-1', entityManager);

            expect(entityManager.getRepository).toHaveBeenCalledWith(RefreshSession);
            expect(managerRepo.create).toHaveBeenCalledTimes(1);
            expect(managerRepo.save).toHaveBeenCalledTimes(1);
            expect(sessionRepo.save).not.toHaveBeenCalled();
            expect(result.refreshToken).toMatch(/^[0-9a-f]{80}$/);
        });
    });

    describe('rotateSession', () => {
        it('should revoke current session, issue a new token under the same family_id, and return userId + newRefreshToken', async () => {
            const activeSession = makeSession();
            sessionRepo.findOne.mockResolvedValue(activeSession);

            const result = await service.rotateSession('valid-raw-token');

            expect(sessionRepo.findOne).toHaveBeenCalledWith({
                where: { token_hash: hash('valid-raw-token') },
            });

            expect(activeSession.revoked_at).toBeInstanceOf(Date);
            expect(sessionRepo.save).toHaveBeenNthCalledWith(1, activeSession);

            expect(result.userId).toBe('user-1');
            expect(result.newRefreshToken).toMatch(/^[0-9a-f]{80}$/);
            expect(result.newRefreshToken).not.toBe('valid-raw-token');

            expect(sessionRepo.create).toHaveBeenCalledWith({
                user_id: 'user-1',
                family_id: 'family-1',
                token_hash: hash(result.newRefreshToken),
                expires_at: expect.any(Date),
            });
            expect(sessionRepo.save).toHaveBeenCalledTimes(2);
        });

        it('should throw AUTH_SESSION_INVALID when session token hash is not found', async () => {
            sessionRepo.findOne.mockResolvedValue(null);

            await expectRpcFail(
                () => service.rotateSession('unknown-token'),
                ErrorCode.AUTH_SESSION_INVALID,
                GrpcStatus.UNAUTHENTICATED,
            );
        });

        it('should throw AUTH_SESSION_EXPIRED when session expires_at is in the past', async () => {
            sessionRepo.findOne.mockResolvedValue(
                makeSession({ expires_at: new Date(Date.now() - 1000) }),
            );

            await expectRpcFail(
                () => service.rotateSession('valid-raw-token'),
                ErrorCode.AUTH_SESSION_EXPIRED,
                GrpcStatus.UNAUTHENTICATED,
            );
        });

        it('should throw AUTH_SESSION_CONCURRENT_REQUEST (ABORTED) when revoked within 15s grace period', async () => {
            sessionRepo.findOne.mockResolvedValue(
                makeSession({ revoked_at: new Date(Date.now() - 5 * 1000) }),
            );

            await expectRpcFail(
                () => service.rotateSession('valid-raw-token'),
                ErrorCode.AUTH_SESSION_CONCURRENT_REQUEST,
                GrpcStatus.ABORTED,
            );
            expect(sessionRepo.update).not.toHaveBeenCalled();
        });

        it('should revoke entire token family and throw AUTH_SESSION_REUSE_DETECTED when revoked past 15s grace period', async () => {
            sessionRepo.findOne.mockResolvedValue(
                makeSession({ revoked_at: new Date(Date.now() - 20 * 1000) }),
            );

            await expectRpcFail(
                () => service.rotateSession('valid-raw-token'),
                ErrorCode.AUTH_SESSION_REUSE_DETECTED,
                GrpcStatus.PERMISSION_DENIED,
            );

            expect(sessionRepo.update).toHaveBeenCalledWith(
                { family_id: 'family-1' },
                { revoked_at: expect.any(Date) },
            );
            expect(sessionRepo.save).not.toHaveBeenCalled();
        });
    });

    describe('revokeFamilyByToken', () => {
        it('should do nothing when token does not match any session', async () => {
            sessionRepo.findOne.mockResolvedValue(null);

            await service.revokeFamilyByToken('non-existent-token');

            expect(sessionRepo.update).not.toHaveBeenCalled();
        });

        it('should revoke all unrevoked sessions sharing the same family_id', async () => {
            sessionRepo.findOne.mockResolvedValue(makeSession({ family_id: 'fam-99' }));

            await service.revokeFamilyByToken('valid-raw-token');

            expect(sessionRepo.update).toHaveBeenCalledWith(
                { family_id: 'fam-99', revoked_at: IsNull() },
                { revoked_at: expect.any(Date) },
            );
        });
    });

    describe('revokeAllForUser', () => {
        it('should revoke all active sessions for the specified userId', async () => {
            await service.revokeAllForUser('user-42', entityManager);

            expect(entityManager.getRepository).toHaveBeenCalledWith(RefreshSession);
            expect(managerRepo.update).toHaveBeenCalledWith(
                { user_id: 'user-42', revoked_at: IsNull() },
                { revoked_at: expect.any(Date) },
            );
        });
    });
});