import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    ManyToOne,
    JoinColumn,
    Index,
    CreateDateColumn,
} from 'typeorm';
import { User } from './user.entity';
import { VerificationChannel, VerificationPurpose } from '../../../enums/identity.enum';

@Entity('verification_codes')
export class VerificationCode {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Index()
    @Column({ type: 'uuid' })
    user_id: string;

    @ManyToOne(() => User, (user) => user.verification_codes, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'user_id' })
    user: User;

    @Column({
        type: 'enum',
        enum: VerificationChannel,
    })
    channel: VerificationChannel;

    @Column({
        type: 'enum',
        enum: VerificationPurpose,
    })
    purpose: VerificationPurpose;

    @Column({ type: 'text' })
    code_hash: string;

    @Column({ type: 'timestamptz' })
    expires_at: Date;

    @Column({ type: 'int', default: 0 })
    attempts: number;

    @Column({ type: 'timestamptz', nullable: true })
    consumed_at: Date;

    @CreateDateColumn({ type: 'timestamptz' })
    created_at: Date;
}