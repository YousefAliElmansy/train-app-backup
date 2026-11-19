import * as crypto from 'crypto';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { TokenService } from './token.service';

describe('TokenService', () => {
    let jwtService: jest.Mocked<JwtService>;
    let configService: jest.Mocked<ConfigService>;
    let validPem: string;

    beforeAll(() => {
        const { privateKey } = crypto.generateKeyPairSync('rsa', {
            modulusLength: 2048,
            privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
            publicKeyEncoding: { type: 'spki', format: 'pem' },
        });
        validPem = privateKey;
    });

    beforeEach(() => {
        jwtService = {
            signAsync: jest.fn().mockResolvedValue('signed-rs256-jwt'),
        } as any;

        configService = {
            get: jest.fn().mockReturnValue(validPem),
        } as any;
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    describe('constructor', () => {
        it('should throw an error when JWT_PRIVATE_KEY is missing', () => {
            configService.get.mockReturnValue(undefined);

            expect(() => new TokenService(jwtService, configService)).toThrow(
                'JWT_PRIVATE_KEY is not defined in environment variables',
            );
        });

        it('should parse escaped newlines and surrounding quotes in JWT_PRIVATE_KEY', () => {
            const escapedQuotedPem = `"${validPem.replace(/\n/g, '\\n')}"`;
            configService.get.mockReturnValue(escapedQuotedPem);

            const service = new TokenService(jwtService, configService);
            expect(service).toBeDefined();
        });
    });

    describe('generateAccessToken', () => {
        it('should sign JWT with RS256, 15m expiry, privateKey, and generated UUID jti', async () => {
            const service = new TokenService(jwtService, configService);

            const result = await service.generateAccessToken(
                'user-123',
                'yousef@example.com',
                'PASSENGER',
            );

            expect(result.accessToken).toBe('signed-rs256-jwt');
            expect(result.jti).toMatch(
                /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
            );

            expect(jwtService.signAsync).toHaveBeenCalledTimes(1);
            expect(jwtService.signAsync).toHaveBeenCalledWith(
                {
                    sub: 'user-123',
                    email: 'yousef@example.com',
                    role: 'PASSENGER',
                    jti: result.jti,
                },
                {
                    privateKey: expect.any(crypto.KeyObject),
                    algorithm: 'RS256',
                    expiresIn: '15m',
                },
            );
        });
    });

    describe('generateRefreshToken & hashToken', () => {
        it('should generate an 80-char hex refresh token and matching SHA-256 hash', () => {
            const service = new TokenService(jwtService, configService);

            const { rawRefreshToken, tokenHash } = service.generateRefreshToken();

            expect(rawRefreshToken).toMatch(/^[0-9a-f]{80}$/);
            expect(tokenHash).toHaveLength(64);
            expect(tokenHash).toBe(service.hashToken(rawRefreshToken));
        });

        it('should trim whitespace before hashing in hashToken', () => {
            const service = new TokenService(jwtService, configService);

            const cleanHash = service.hashToken('my-secret-token');
            const paddedHash = service.hashToken('   my-secret-token\n  ');

            expect(paddedHash).toBe(cleanHash);
            expect(cleanHash).toBe(
                crypto.createHash('sha256').update('my-secret-token').digest('hex'),
            );
        });
    });
});