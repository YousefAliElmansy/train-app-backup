import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'crypto';

export interface ProtectedPassengerId {
    fingerprint: Buffer;
    masked: string;
}

@Injectable()
export class NationalIdCryptoHelper {
    private readonly pepper: string;

    constructor(private readonly configService: ConfigService) {
        const secret = this.configService.get<string>('inventory.security.nationalIdHmacSecret');
        if (!secret) {
            throw new Error('NATIONAL_ID_HMAC_SECRET is required for passenger fingerprint hashing');
        }
        this.pepper = secret;
    }

    protect(rawNationalId: string): ProtectedPassengerId {
        const normalized = rawNationalId.trim().replace(/\s+/g, '');
        const fingerprint = createHmac('sha256', this.pepper)
            .update(normalized)
            .digest();

        return {
            fingerprint,
            masked: this.mask(normalized),
        };
    }

    private mask(id: string): string {
        if (id.length <= 4) {
            return '*'.repeat(id.length);
        }
        const visiblePrefix = id.slice(0, Math.min(7, id.length - 2));
        const visibleSuffix = id.slice(-2);
        const hiddenCount = Math.max(2, id.length - visiblePrefix.length - visibleSuffix.length);
        return `${visiblePrefix}${'*'.repeat(hiddenCount)}${visibleSuffix}`;
    }
}