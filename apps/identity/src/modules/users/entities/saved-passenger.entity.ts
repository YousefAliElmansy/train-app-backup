import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    ManyToOne,
    JoinColumn,
    Index,
} from 'typeorm';
import { User } from './user.entity';

@Entity('saved_passengers')
export class SavedPassenger {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Index()
    @Column({ type: 'uuid' })
    user_id: string;

    @ManyToOne(() => User, (user) => user.saved_passengers, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'user_id' })
    user: User;

    @Column({ type: 'text' })
    first_name: string;

    @Column({ type: 'text' })
    last_name: string;

    @Column({ type: 'bytea' })
    national_id_enc: Buffer;

    @Index()
    @Column({ type: 'bytea' })
    national_id_hash: Buffer;
}