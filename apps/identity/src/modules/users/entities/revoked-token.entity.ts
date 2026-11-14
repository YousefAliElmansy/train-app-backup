import {
    Entity,
    PrimaryColumn,
    Column,
    ManyToOne,
    JoinColumn,
    Index,
} from 'typeorm';
import { User } from './user.entity';

@Entity('revoked_tokens')
export class RevokedToken {
    @PrimaryColumn({ type: 'uuid' })
    jti: string;

    @Index()
    @Column({ type: 'uuid' })
    user_id: string;

    @ManyToOne(() => User, (user) => user.revoked_tokens, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'user_id' })
    user: User;

    @Column({ type: 'timestamptz' })
    expires_at: Date;

    @Column({ type: 'text' })
    reason: string;
}