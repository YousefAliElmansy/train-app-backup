import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { status } from '@grpc/grpc-js';
import * as bcrypt from 'bcrypt';
import { ErrorCode } from '@app/common';
import { UsersService } from '../../users/users.service';
import { TokenService } from '../services/token.service';
import { SessionService } from '../services/session.service';
import { AuthResponseDto } from '../dtos/auth-response.dto';
import { UserStatus } from '../../../enums/identity.enum';
import { SigninDto } from '../dtos/signin.dto';

const DUMMY_HASH = bcrypt.hashSync('dummy-password', 10);

@Injectable()
export class SigninUseCase {
    constructor(
        private readonly usersService: UsersService,
        private readonly tokenService: TokenService,
        private readonly sessionService: SessionService,
    ) { }

    private fail(code: ErrorCode, grpc: status): never {
        throw new RpcException({ code: grpc, message: JSON.stringify({ code }) });
    }

    async execute(dto: SigninDto): Promise<AuthResponseDto> {
        const user = await this.usersService.findByEmail(dto.email);
        const passwordOk = await bcrypt.compare(
            dto.password,
            user?.password_hash ?? DUMMY_HASH,
        );

        if (!user || !passwordOk) {
            this.fail(ErrorCode.AUTH_INVALID_CREDENTIALS, status.UNAUTHENTICATED);
        }

        if (!user.email_verified_at) {
            this.fail(ErrorCode.AUTH_ACCOUNT_NOT_VERIFIED, status.PERMISSION_DENIED);
        }

        if (user.status === UserStatus.SUSPENDED) {
            this.fail(ErrorCode.AUTH_ACCOUNT_SUSPENDED, status.PERMISSION_DENIED);
        }

        const session = await this.sessionService.createSession(user.id);
        const { accessToken } = await this.tokenService.generateAccessToken(
            user.id,
            user.email,
            user.role,
        );

        return {
            id: user.id,
            email: user.email,
            accessToken,
            refreshToken: session.refreshToken,
        };
    }
}