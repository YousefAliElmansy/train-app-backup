import {
    ExecutionContext,
    Injectable,
    UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { ErrorCode } from '@app/common';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
    constructor(private reflector: Reflector) {
        super();
    }

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
            context.getHandler(),
            context.getClass(),
        ]);

        if (isPublic) {
            const req = context.switchToHttp().getRequest();
            const authHeader = req.headers?.authorization;
            if (authHeader && authHeader.startsWith('Bearer ')) {
                try {
                    await super.canActivate(context);
                } catch {
                }
            }
            return true;
        }

        return (await super.canActivate(context)) as boolean;
    }

    handleRequest(err: any, user: any, info: any) {
        if (info?.name === 'TokenExpiredError') {
            throw new UnauthorizedException({
                code: ErrorCode.AUTH_TOKEN_EXPIRED,
            });
        }

        if (info?.name === 'JsonWebTokenError') {
            throw new UnauthorizedException({
                code: ErrorCode.AUTH_TOKEN_INVALID,
            });
        }

        if (err) {
            throw err;
        }

        if (!user) {
            throw new UnauthorizedException({
                code: ErrorCode.AUTH_UNAUTHORIZED,
            });
        }

        return user;
    }
}