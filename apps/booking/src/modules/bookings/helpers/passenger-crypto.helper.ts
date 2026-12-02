import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'crypto';

@Injectable()
export class PassengerCryptoHelper {
    private readonly aesKey: Buffer;
    private readonly hmacSecret: string;

    constructor(config: ConfigService) {
        const rawKey = config.get<string>('booking.security.encryptionKey')!;
        this.aesKey = createHash('sha256').update(rawKey).digest();
        this.hmacSecret = config.get<string>('booking.security.hmacSecret')!;
    }

    protectNationalId(nationalId: string): {
        encrypted: string;
        fingerprint: Buffer;
        masked: string;
    } {
        const clean = nationalId.trim();
        const iv = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', this.aesKey, iv);
        const ciphertext = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
        const tag = cipher.getAuthTag();

        const encrypted = `${iv.toString('hex')}:${tag.toString('hex')}:${ciphertext.toString('hex')}`;
        const fingerprint = createHmac('sha256', this.hmacSecret).update(clean).digest();
        const masked =
            clean.length >= 14
                ? `${clean.slice(0, 7)}*****${clean.slice(-2)}`
                : `${clean.slice(0, 3)}****${clean.slice(-2)}`;

        return { encrypted, fingerprint, masked };
    }

    decryptNationalId(encryptedPayload: string): string {
        const [ivHex, tagHex, cipherHex] = encryptedPayload.split(':');
        const decipher = createDecipheriv(
            'aes-256-gcm',
            this.aesKey,
            Buffer.from(ivHex, 'hex'),
        );
        decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
        const decrypted = Buffer.concat([
            decipher.update(Buffer.from(cipherHex, 'hex')),
            decipher.final(),
        ]);
        return decrypted.toString('utf8');
    }
}