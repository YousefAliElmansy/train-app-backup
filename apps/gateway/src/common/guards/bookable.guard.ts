import {
    CanActivate,
    ExecutionContext,
    Inject,
    Injectable,
    OnModuleInit,
} from '@nestjs/common';
import { ClientGrpc } from '@nestjs/microservices';
import { lastValueFrom } from 'rxjs';
import { DomainError, ErrorCode } from '@app/common';
import { IdentityGrpcService } from '../../modules/auth/interfaces/identity-grpc.interface';

@Injectable()
export class BookableGuard implements CanActivate, OnModuleInit {
    private identityService!: IdentityGrpcService;

    constructor(@Inject('IDENTITY_PACKAGE') private readonly client: ClientGrpc) { }

    onModuleInit() {
        this.identityService =
            this.client.getService<IdentityGrpcService>('IdentityService');
    }

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const request = context.switchToHttp().getRequest();
        const user = request.user;
        const userId = user?.sub || user?.userId;

        if (!userId) {
            throw new DomainError(ErrorCode.AUTH_TOKEN_MALFORMED);
        }

        const profile = await lastValueFrom(
            this.identityService.getProfile({ userId }),
        );

        if (!profile?.isBookable) {
            throw new DomainError(ErrorCode.AUTH_NOT_BOOKABLE);
        }

        return true;
    }
}