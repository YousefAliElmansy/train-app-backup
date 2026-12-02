import {
    Column,
    CreateDateColumn,
    Entity,
    Index,
    PrimaryGeneratedColumn,
    UpdateDateColumn,
} from 'typeorm';

export enum RefundStatus {
    PENDING = 'pending',
    PROCESSING = 'processing',
    REFUNDED = 'refunded',
    FAILED = 'failed',
}

@Entity('refunds')
export class Refund {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Index('uq_refunds_idempotency_key', { unique: true })
    @Column({ type: 'varchar', length: 255, unique: true })
    idempotency_key: string;

    @Index('idx_refunds_payment_id')
    @Column({ type: 'uuid' })
    payment_id: string;

    @Index('idx_refunds_booking_id')
    @Column({ type: 'uuid' })
    booking_id: string;

    @Index('idx_refunds_ticket_id')
    @Column({ type: 'uuid', nullable: true })
    ticket_id: string | null;

    @Column({ type: 'uuid', nullable: true })
    traveller_id: string | null;

    @Column({ type: 'varchar', length: 32, default: 'test-double' })
    provider: string;

    @Column({ type: 'varchar', length: 255, nullable: true })
    provider_intent_id: string | null;

    @Index('idx_refunds_provider_refund_id')
    @Column({ type: 'varchar', length: 255, nullable: true })
    provider_refund_id: string | null;

    @Column({ type: 'integer' })
    amount_piasters: number;

    @Column({ type: 'varchar', length: 8, default: 'EGP' })
    currency: string;

    @Column({ type: 'varchar', length: 64, nullable: true })
    outcome_code: string | null;

    @Column({ type: 'varchar', length: 64, nullable: true })
    reason: string | null;

    @Index('idx_refunds_status')
    @Column({
        type: 'enum',
        enum: RefundStatus,
        default: RefundStatus.PENDING,
    })
    status: RefundStatus;

    @Column({ type: 'integer', default: 0 })
    attempt_count: number;

    @Column({ type: 'text', nullable: true })
    failure_reason: string | null;

    @Column({ type: 'timestamptz', nullable: true })
    refunded_at: Date | null;

    @Column({ type: 'timestamptz', nullable: true })
    failed_at: Date | null;

    @CreateDateColumn({ type: 'timestamptz' })
    created_at: Date;

    @UpdateDateColumn({ type: 'timestamptz' })
    updated_at: Date;
}