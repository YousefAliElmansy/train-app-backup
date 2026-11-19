import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { ErrorCode } from '@app/common';
import { JwtPayload } from '../interfaces/jwt-payload.interface';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
    constructor(configService: ConfigService) {
        const rawPublicKey = configService.get<string>('JWT_PUBLIC_KEY');
        if (!rawPublicKey) {
            throw new Error('JWT_PUBLIC_KEY is not defined in environment variables');
        }

        const publicKey = rawPublicKey.replace(/\\n/g, '\n');

        super({
            jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
            ignoreExpiration: false,
            secretOrKey: publicKey,
            algorithms: ['RS256'],
        });
    }

    async validate(payload: JwtPayload) {
        if (!payload || !payload.sub) {
            throw new UnauthorizedException({
                code: ErrorCode.AUTH_TOKEN_MALFORMED,
            });
        }

        // return {
        //     userId: payload.sub,
        //     email: payload.email,
        //     role: payload.role,
        //     jti: payload.jti,
        // };

        return {
            sub: payload.sub,
            userId: payload.sub,
            email: payload.email,
            role: payload.role,
            jti: payload.jti,
        };
    }
}