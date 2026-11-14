import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { UsersModule } from '../users/users.module';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { AUTH_USE_CASES } from './use-cases';
import { SessionService } from './services/session.service';
import { OtpService } from './services/otp.service';
import { TokenService } from './services/token.service';
import { OutboxModule } from 'libs/outbox/src';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RefreshSession } from '../users/entities/refresh-session.entity';

@Module({
    imports: [
        TypeOrmModule.forFeature([RefreshSession]),
        UsersModule,
        OutboxModule,
        JwtModule.registerAsync({
            inject: [ConfigService],
            useFactory: (config: ConfigService) => {
                const rawPrivateKey = config.get<string>('JWT_PRIVATE_KEY');
                const rawPublicKey = config.get<string>('JWT_PUBLIC_KEY');

                return {
                    privateKey: rawPrivateKey ? rawPrivateKey.replace(/\\n/g, '\n') : undefined,
                    publicKey: rawPublicKey ? rawPublicKey.replace(/\\n/g, '\n') : undefined,
                    signOptions: {
                        algorithm: 'RS256',
                        expiresIn: '15m',
                    },
                };
            },
        }),
    ],
    controllers: [AuthController],
    providers: [
        ...AUTH_USE_CASES,
        AuthService,
        SessionService,
        OtpService,
        TokenService,
    ],
    exports: [
        AuthService,
        TokenService,
    ],
})
export class AuthModule { }