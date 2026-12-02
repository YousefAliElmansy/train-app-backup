import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    CreateDateColumn,
    Index,
} from 'typeorm';

export enum StripeWebhookStatus {
    RECEIVED = 'received',
    PROCESSED = 'processed',
    IGNORED = 'ignored',
    FAILED = 'failed',
}

@Entity('stripe_webhook_events')
@Index('idx_stripe_webhook_object_type_created', ['object_id', 'event_type', 'stripe_created_at'])
export class StripeWebhookEvent {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column({ type: 'varchar', length: 255, unique: true })
    stripe_event_id: string;

    @Column({ type: 'varchar', length: 120 })
    event_type: string;

    @Column({ type: 'varchar', length: 255, nullable: true })
    object_id: string | null;

    @Column({ type: 'bigint', nullable: true })
    stripe_created_at: number | null;

    @Column({ type: 'boolean', default: false })
    livemode: boolean;

    @Column({
        type: 'enum',
        enum: StripeWebhookStatus,
        default: StripeWebhookStatus.RECEIVED,
    })
    status: StripeWebhookStatus;

    @Column({ type: 'varchar', length: 120, nullable: true })
    ignore_reason: string | null;

    @CreateDateColumn({ type: 'timestamptz' })
    received_at: Date;

    @Column({ type: 'timestamptz', nullable: true })
    processed_at: Date | null;
}