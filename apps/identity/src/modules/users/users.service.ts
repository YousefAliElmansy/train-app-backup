import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import * as crypto from 'crypto';
import { UsersRepository } from './users.repository';
import { User } from './entities/user.entity';
import { ConfigType } from '@nestjs/config';
import { Inject } from '@nestjs/common';
import { identityConfig } from '../../config/config';

@Injectable()
export class UsersService {
    private readonly hmacSecret: string;
    private readonly encryptionKey: Buffer;

    constructor(
        private readonly usersRepository: UsersRepository,
        @Inject(identityConfig.KEY)
        private readonly config: ConfigType<typeof identityConfig>,
    ) {
        if (!this.config.nationalIdHmacSecret) {
            throw new Error('nationalIdHmacSecret is required in identity config');
        }
        this.hmacSecret = this.config.nationalIdHmacSecret;

        if (!this.config.encryptionKey) {
            throw new Error('encryptionKey is required in identity config');
        }
        this.encryptionKey = Buffer.from(this.config.encryptionKey, 'utf-8');

        if (this.encryptionKey.length !== 32) {
            throw new Error(
                `encryptionKey must be exactly 32 bytes for AES-256. Current length: ${this.encryptionKey.length}`,
            );
        }
    }

    async findByEmail(email: string): Promise<User | null> {
        return this.usersRepository.findByEmail(email);
    }

    async findByPhone(phone: string): Promise<User | null> {
        return this.usersRepository.findByPhone(phone);
    }

    async findByNationalId(nationalId: string): Promise<User | null> {
        const nationalIdHash = this.hashNationalId(nationalId);
        return this.usersRepository.findByNationalIdHash(nationalIdHash);
    }

    async createWithManager(
        manager: EntityManager,
        userData: {
            email: string;
            phone: string;
            first_name: string;
            last_name: string;
            passwordHash: string;
            nationalId: string;
        },
    ): Promise<User> {
        const nationalIdEnc = this.encryptNationalId(userData.nationalId);
        const nationalIdHash = this.hashNationalId(userData.nationalId);

        return this.usersRepository.createWithManager(manager, {
            email: userData.email,
            phone: userData.phone,
            first_name: userData.first_name,
            last_name: userData.last_name,
            password_hash: userData.passwordHash,
            national_id_enc: nationalIdEnc,
            national_id_hash: nationalIdHash,
        });
    }

    public hashNationalId(nationalId: string): Buffer {
        return crypto
            .createHmac('sha256', this.hmacSecret)
            .update(nationalId.trim())
            .digest();
    }

    public encryptNationalId(nationalId: string): Buffer {
        const iv = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv('aes-256-gcm', this.encryptionKey, iv);

        const encrypted = Buffer.concat([
            cipher.update(nationalId.trim(), 'utf8'),
            cipher.final(),
        ]);
        const tag = cipher.getAuthTag();

        return Buffer.concat([iv, tag, encrypted]);
    }

    public decryptNationalId(encryptedBuffer: Buffer): string {
        const iv = encryptedBuffer.subarray(0, 12);
        const tag = encryptedBuffer.subarray(12, 28);
        const text = encryptedBuffer.subarray(28);

        const decipher = crypto.createDecipheriv('aes-256-gcm', this.encryptionKey, iv);
        decipher.setAuthTag(tag);

        return decipher.update(text, undefined, 'utf8') + decipher.final('utf8');
    }
}