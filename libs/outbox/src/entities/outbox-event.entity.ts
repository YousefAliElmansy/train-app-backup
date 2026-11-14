import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    CreateDateColumn,
    Index,
} from 'typeorm';

export enum OutboxStatus {
    PENDING = 'pending',
    PUBLISHED = 'published',
    DEAD = 'dead',
}

@Entity('outbox_events')
@Index('outbox_published_cleanup_idx', ['occurred_at'])
export class OutboxEvent {
    @PrimaryGeneratedColumn('identity', { type: 'bigint', generatedIdentity: 'ALWAYS' })
    seq: string;

    @Column({ type: 'uuid', unique: true })
    event_id: string;

    @Column({ type: 'text' })
    event_type: string;

    @Column({ type: 'int', default: 1 })
    event_version: number;

    @Column({ type: 'text', nullable: true })
    destination_exchange: string | null;

    @Column({ type: 'text' })
    routing_key: string;

    @Column({ type: 'text' })
    aggregate_type: string;

    @Column({ type: 'uuid' })
    aggregate_id: string;

    @Column({ type: 'int', nullable: true })
    aggregate_version: number | null;

    @Column({ type: 'jsonb' })
    payload: Record<string, any>;

    @Column({ type: 'jsonb' })
    headers: {
        correlationId: string;
        causationId?: string;
        [key: string]: any;
    };

    @CreateDateColumn({ type: 'timestamptz' })
    occurred_at: Date;

    @Column({
        type: 'enum',
        enum: OutboxStatus,
        default: OutboxStatus.PENDING,
    })
    status: OutboxStatus;
}