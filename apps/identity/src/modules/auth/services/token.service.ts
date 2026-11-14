import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { JwtPayload } from 'libs/auth/src/interfaces/jwt-payload.interface';

@Injectable()
export class TokenService {
    private readonly privateKey: crypto.KeyObject;

    constructor(
        private readonly jwtService: JwtService,
        config: ConfigService,
    ) {
        const raw = config.get<string>('JWT_PRIVATE_KEY');
        if (!raw) {
            throw new Error('JWT_PRIVATE_KEY is not defined in environment variables');
        }

        const formattedPem = raw
            .replace(/^["']|["']$/g, '')
            .replace(/\\n/g, '\n')
            .trim();

        this.privateKey = crypto.createPrivateKey(formattedPem);
    }

    async generateAccessToken(
        userId: string,
        email: string,
        role: string,
    ): Promise<{ accessToken: string; jti: string }> {
        const jti = crypto.randomUUID();
        const payload: JwtPayload = { sub: userId, email, role, jti };

        const accessToken = await this.jwtService.signAsync(payload, {
            privateKey: this.privateKey,
            algorithm: 'RS256',
            expiresIn: '15m',
        });

        return { accessToken, jti };
    }

    generateRefreshToken(): { rawRefreshToken: string; tokenHash: string } {
        const rawRefreshToken = crypto.randomBytes(40).toString('hex');
        const tokenHash = this.hashToken(rawRefreshToken);
        return { rawRefreshToken, tokenHash };
    }

    hashToken(token: string): string {
        return crypto.createHash('sha256').update(token.trim()).digest('hex');
    }
}