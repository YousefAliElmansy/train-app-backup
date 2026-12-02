import { ConfigService } from '@nestjs/config';
import { createHmac } from 'crypto';
import { PassengerCryptoHelper } from './passenger-crypto.helper';

describe('PassengerCryptoHelper', () => {
    let helper: PassengerCryptoHelper;
    let configServiceMock: { get: jest.Mock };

    const encryptionKey = 'super-secret-encryption-key-for-tests';
    const hmacSecret = 'super-secret-hmac-key-for-tests';

    beforeEach(() => {
        configServiceMock = {
            get: jest.fn((key: string) => {
                if (key === 'booking.security.encryptionKey') return encryptionKey;
                if (key === 'booking.security.hmacSecret') return hmacSecret;
                return undefined;
            }),
        };

        helper = new PassengerCryptoHelper(configServiceMock as unknown as ConfigService);
    });

    describe('protectNationalId & decryptNationalId', () => {
        it('should encrypt, fingerprint, mask a 14-digit national ID, and round-trip decrypt cleanly', () => {
            const rawId = '  30101011234567  ';
            const cleanId = '30101011234567';

            const protectedResult = helper.protectNationalId(rawId);

            expect(protectedResult.masked).toBe('3010101*****67');
            expect(Buffer.isBuffer(protectedResult.fingerprint)).toBe(true);

            const expectedHmac = createHmac('sha256', hmacSecret).update(cleanId).digest();
            expect(protectedResult.fingerprint.equals(expectedHmac)).toBe(true);

            const parts = protectedResult.encrypted.split(':');
            expect(parts).toHaveLength(3);
            expect(parts[0]).toMatch(/^[0-9a-f]{24}$/); // 12-byte IV in hex
            expect(parts[1]).toMatch(/^[0-9a-f]{32}$/); // 16-byte GCM auth tag in hex
            expect(parts[2].length).toBeGreaterThan(0);

            const decrypted = helper.decryptNationalId(protectedResult.encrypted);
            expect(decrypted).toBe(cleanId);
        });

        it('should use shorter mask format when ID length is less than 14', () => {
            const shortId = '123456789';
            const result = helper.protectNationalId(shortId);

            expect(result.masked).toBe('123****89');
            expect(helper.decryptNationalId(result.encrypted)).toBe(shortId);
        });

        it('should generate unique IVs and ciphertexts across calls for the same national ID', () => {
            const first = helper.protectNationalId('30101011234567');
            const second = helper.protectNationalId('30101011234567');

            expect(first.encrypted).not.toBe(second.encrypted);
            expect(first.fingerprint.equals(second.fingerprint)).toBe(true);
            expect(helper.decryptNationalId(first.encrypted)).toBe('30101011234567');
            expect(helper.decryptNationalId(second.encrypted)).toBe('30101011234567');
        });

        it('should throw when ciphertext or auth tag is tampered with', () => {
            const { encrypted } = helper.protectNationalId('30101011234567');
            const [ivHex, tagHex, cipherHex] = encrypted.split(':');
            const tamperedCipher =
                cipherHex.slice(0, -2) + (cipherHex.slice(-2) === '00' ? 'ff' : '00');
            const tamperedPayload = `${ivHex}:${tagHex}:${tamperedCipher}`;

            expect(() => helper.decryptNationalId(tamperedPayload)).toThrow();
        });
    });
});