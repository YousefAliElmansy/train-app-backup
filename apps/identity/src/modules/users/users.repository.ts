import { Injectable } from '@nestjs/common';
import { EntityManager, Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { User } from './entities/user.entity';

@Injectable()
export class UsersRepository {
    constructor(
        @InjectRepository(User)
        private readonly repo: Repository<User>,
    ) { }

    async findByEmail(email: string): Promise<User | null> {
        return this.repo.findOne({ where: { email } });
    }

    async findByPhone(phone: string): Promise<User | null> {
        return this.repo.findOne({ where: { phone } });
    }

    async findByNationalIdHash(nationalIdHash: Buffer): Promise<User | null> {
        return this.repo.findOne({ where: { national_id_hash: nationalIdHash } });
    }

    async createWithManager(
        manager: EntityManager,
        userData: {
            email: string;
            phone: string;
            first_name: string;
            last_name: string;
            password_hash: string;
            national_id_enc: Buffer;
            national_id_hash: Buffer;
        },
    ): Promise<User> {
        const user = manager.create(User, {
            email: userData.email,
            phone: userData.phone,
            first_name: userData.first_name,
            last_name: userData.last_name,
            password_hash: userData.password_hash,
            national_id_enc: userData.national_id_enc,
            national_id_hash: userData.national_id_hash,
        });
        return manager.save(User, user);
    }
}