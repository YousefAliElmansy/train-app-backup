import {
    Injectable,
    CanActivate,
    ExecutionContext,
    ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { JwtPayload } from '../interfaces/jwt-payload.interface';

@Injectable()
export class RolesGuard implements CanActivate {
    constructor(private readonly reflector: Reflector) { }

    canActivate(context: ExecutionContext): boolean {
        const requiredRoles = this.reflector.getAllAndOverride<string[]>(
            ROLES_KEY,
            [context.getHandler(), context.getClass()],
        );

        if (!requiredRoles || requiredRoles.length === 0) {
            return true;
        }

        const request = context.switchToHttp().getRequest();
        const user = request.user as JwtPayload | undefined;
        const userRole = String(user?.role || '').toUpperCase();

        const hasRole = requiredRoles.some(
            (role) => role.toUpperCase() === userRole,
        );

        if (!hasRole) {
            throw new ForbiddenException({
                errorCode: 'FORBIDDEN_INSUFFICIENT_ROLE',
                message: `Access denied. Required role: ${requiredRoles.join(' or ')}.`,
            });
        }

        return true;
    }
}