import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    CreateDateColumn,
    UpdateDateColumn,
    OneToMany,
    Index,
} from 'typeorm';
import { UserRole, UserStatus, UserLocale } from '../../../enums/identity.enum';
import { VerificationCode } from './verification-code.entity';
import { RefreshSession } from './refresh-session.entity';
import { RevokedToken } from './revoked-token.entity';
import { SavedPassenger } from './saved-passenger.entity';

@Entity('users')
export class User {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column({ type: 'citext', unique: true })
    email: string;

    @Column({ type: 'varchar', length: 20, unique: true, nullable: true })
    phone: string;

    @Column({ type: 'text' })
    password_hash: string;

    @Column({ type: 'text' })
    first_name: string;

    @Column({ type: 'text' })
    last_name: string;

    @Column({ type: 'bytea', nullable: true })
    national_id_enc: Buffer | null;

    @Index({ unique: true })
    @Column({ type: 'bytea', nullable: true })
    national_id_hash: Buffer | null;

    @Column({
        type: 'enum',
        enum: UserRole,
        default: UserRole.TRAVELLER,
    })
    role: UserRole;

    @Column({
        type: 'enum',
        enum: UserStatus,
        default: UserStatus.PENDING,
    })
    status: UserStatus;

    @Column({ type: 'timestamptz', nullable: true })
    email_verified_at: Date | null;

    @Column({
        type: 'enum',
        enum: UserLocale,
        default: UserLocale.AR,
    })
    locale: UserLocale;

    @CreateDateColumn({ type: 'timestamptz' })
    created_at: Date;

    @UpdateDateColumn({ type: 'timestamptz' })
    updated_at: Date;

    @OneToMany(() => VerificationCode, (code) => code.user)
    verification_codes: VerificationCode[];

    @OneToMany(() => RefreshSession, (session) => session.user)
    refresh_sessions: RefreshSession[];

    @OneToMany(() => RevokedToken, (token) => token.user)
    revoked_tokens: RevokedToken[];

    @OneToMany(() => SavedPassenger, (passenger) => passenger.user)
    saved_passengers: SavedPassenger[];

    @Column({ type: 'timestamptz', nullable: true })
    profile_completed_at: Date | null;
}