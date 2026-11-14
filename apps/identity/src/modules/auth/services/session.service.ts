import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { status } from '@grpc/grpc-js';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, EntityManager, IsNull } from 'typeorm';
import * as crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { ErrorCode } from '@app/common';
import { RefreshSession } from '../../users/entities/refresh-session.entity';

@Injectable()
export class SessionService {
    private readonly GRACE_PERIOD_SECONDS = 15;
    private readonly REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

    constructor(
        @InjectRepository(RefreshSession)
        private readonly sessionRepo: Repository<RefreshSession>,
    ) { }

    private getRepo(manager?: EntityManager): Repository<RefreshSession> {
        return manager ? manager.getRepository(RefreshSession) : this.sessionRepo;
    }


    async createSession(
        userId: string,
        manager?: EntityManager,
    ): Promise<{ refreshToken: string }> {
        const repo = this.getRepo(manager);
        const rawRefreshToken = crypto.randomBytes(40).toString('hex');

        const session = repo.create({
            user_id: userId,
            family_id: uuidv4(),
            token_hash: this.hashToken(rawRefreshToken),
            expires_at: new Date(Date.now() + this.REFRESH_TTL_MS),
        });

        await repo.save(session);

        return { refreshToken: rawRefreshToken };
    }


    async rotateSession(
        rawToken: string,
        manager?: EntityManager,
    ): Promise<{ userId: string; newRefreshToken: string }> {
        const repo = this.getRepo(manager);

        const session = await repo.findOne({
            where: { token_hash: this.hashToken(rawToken) },
        });

        if (!session) {
            throw new RpcException({
                code: status.UNAUTHENTICATED,
                message: JSON.stringify({ code: ErrorCode.AUTH_SESSION_INVALID }),
            });
        }

        if (session.expires_at < new Date()) {
            throw new RpcException({
                code: status.UNAUTHENTICATED,
                message: JSON.stringify({ code: ErrorCode.AUTH_SESSION_EXPIRED }),
            });
        }

        if (session.revoked_at) {
            const secondsSinceRevocation =
                (Date.now() - session.revoked_at.getTime()) / 1000;

            if (secondsSinceRevocation <= this.GRACE_PERIOD_SECONDS) {
                throw new RpcException({
                    code: status.ABORTED,
                    message: JSON.stringify({
                        code: ErrorCode.AUTH_SESSION_CONCURRENT_REQUEST,
                    }),
                });
            }

            await repo.update(
                { family_id: session.family_id },
                { revoked_at: new Date() },
            );

            throw new RpcException({
                code: status.PERMISSION_DENIED,
                message: JSON.stringify({
                    code: ErrorCode.AUTH_SESSION_REUSE_DETECTED,
                }),
            });
        }

        session.revoked_at = new Date();
        await repo.save(session);

        const newRawRefreshToken = crypto.randomBytes(40).toString('hex');

        const newSession = repo.create({
            user_id: session.user_id,
            family_id: session.family_id,
            token_hash: this.hashToken(newRawRefreshToken),
            expires_at: new Date(Date.now() + this.REFRESH_TTL_MS),
        });

        await repo.save(newSession);

        return {
            userId: session.user_id,
            newRefreshToken: newRawRefreshToken,
        };
    }


    async revokeFamilyByToken(rawToken: string, manager?: EntityManager): Promise<void> {
        const repo = this.getRepo(manager);

        const session = await repo.findOne({
            where: { token_hash: this.hashToken(rawToken) },
        });
        if (!session) return;

        await repo.update(
            { family_id: session.family_id, revoked_at: IsNull() },
            { revoked_at: new Date() },
        );
    }


    async revokeAllForUser(userId: string, manager?: EntityManager): Promise<void> {
        const repo = this.getRepo(manager);

        await repo.update(
            { user_id: userId, revoked_at: IsNull() },
            { revoked_at: new Date() },
        );
    }

    private hashToken(token: string): string {
        return crypto.createHash('sha256').update(token).digest('hex');
    }
}