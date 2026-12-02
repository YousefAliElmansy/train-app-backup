import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class StripeConfigValidator implements OnModuleInit {
    constructor(private readonly configService: ConfigService) { }

    onModuleInit(): void {
        this.validateSecretKey();
    }

    getSecretKey(): string {
        return this.validateSecretKey();
    }

    private validateSecretKey(): string {
        const secretKey =
            this.configService.get<string>('STRIPE_SECRET_KEY') ??
            this.configService.get<string>('stripe.secretKey') ??
            '';

        const trimmed = secretKey.trim();
        const isValidPrefix =
            trimmed.startsWith('sk_test_') ||
            trimmed.startsWith('sk_live_') ||
            trimmed.startsWith('rk_test_') ||
            trimmed.startsWith('rk_live_');

        if (!trimmed || !isValidPrefix || trimmed.length < 16) {
            throw new Error(
                'Invalid or missing configuration variable [STRIPE_SECRET_KEY]: expected a valid Stripe secret key starting with sk_test_ or sk_live_.',
            );
        }

        return trimmed;
    }
}