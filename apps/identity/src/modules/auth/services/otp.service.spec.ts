import * as crypto from 'crypto';
import { OtpService } from './otp.service';

jest.mock('crypto', () => {
    const actual = jest.requireActual<typeof import('crypto')>('crypto');
    return {
        ...actual,
        randomInt: jest.fn(actual.randomInt),
    };
});

describe('OtpService', () => {
    let service: OtpService;

    beforeEach(() => {
        service = new OtpService();
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    describe('generateOtp', () => {
        it('should generate a 6-digit numeric string by default', () => {
            const otp = service.generateOtp();

            expect(otp).toMatch(/^\d{6}$/);
            const num = Number(otp);
            expect(num).toBeGreaterThanOrEqual(100000);
            expect(num).toBeLessThanOrEqual(999999);
        });

        it('should generate an OTP matching custom length parameter', () => {
            const otp4 = service.generateOtp(4);
            expect(otp4).toMatch(/^\d{4}$/);

            const otp8 = service.generateOtp(8);
            expect(otp8).toMatch(/^\d{8}$/);
        });

        it('should delegate range [10^(len-1), 10^len] to crypto.randomInt', () => {
            (crypto.randomInt as jest.Mock).mockReturnValueOnce(482910);

            const otp = service.generateOtp(6);

            expect(crypto.randomInt).toHaveBeenCalledWith(100000, 1000000);
            expect(otp).toBe('482910');
        });
    });

    describe('hashOtp', () => {
        it('should return a 64-character lowercase SHA-256 hex digest', () => {
            const hash = service.hashOtp('123456');

            expect(hash).toHaveLength(64);
            expect(hash).toBe(
                crypto.createHash('sha256').update('123456').digest('hex'),
            );
        });

        it('should trim leading and trailing whitespace before hashing', () => {
            const cleanHash = service.hashOtp('654321');
            const paddedHash = service.hashOtp('  654321\n\t ');

            expect(paddedHash).toBe(cleanHash);
        });
    });

    describe('verifyOtp', () => {
        it('should return true when input OTP matches stored SHA-256 hash', () => {
            const storedHash = service.hashOtp('908172');

            expect(service.verifyOtp('908172', storedHash)).toBe(true);
            expect(service.verifyOtp(' 908172 ', storedHash)).toBe(true);
        });

        it('should return false when input OTP does not match stored hash of same byte length', () => {
            const storedHash = service.hashOtp('908172');

            expect(service.verifyOtp('111111', storedHash)).toBe(false);
        });

        it('should return false without throwing when storedHash has a different byte length', () => {
            expect(service.verifyOtp('908172', 'abcd')).toBe(false);
            expect(service.verifyOtp('908172', '')).toBe(false);
        });
    });
});