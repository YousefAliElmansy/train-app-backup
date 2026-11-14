import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';

@Injectable()
export class OtpService {

    generateOtp(length = 6): string {
        const min = Math.pow(10, length - 1);
        const max = Math.pow(10, length) - 1;
        return crypto.randomInt(min, max + 1).toString();
    }


    hashOtp(code: string): string {
        return crypto
            .createHash('sha256')
            .update(code.trim())
            .digest('hex');
    }


    verifyOtp(code: string, storedHash: string): boolean {
        const inputHash = this.hashOtp(code);
        const inputBuffer = Buffer.from(inputHash, 'hex');
        const storedBuffer = Buffer.from(storedHash, 'hex');

        if (inputBuffer.length !== storedBuffer.length) {
            return false;
        }

        return crypto.timingSafeEqual(inputBuffer, storedBuffer);
    }
}