import {
    Column,
    CreateDateColumn,
    Entity,
    Index,
    PrimaryGeneratedColumn,
    UpdateDateColumn,
} from 'typeorm';

export enum PaymentStatus {
    PENDING = 'pending',
    CAPTURED = 'captured',
    CANCELLED = 'cancelled',
    FAILED = 'failed',
    REFUNDED = 'refunded',
}

@Entity('payments')
export class Payment {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Index('idx_payments_booking_id')
    @Column({ type: 'uuid' })
    booking_id: string;

    @Column({ type: 'varchar', length: 64, nullable: true })
    booking_reference: string | null;

    @Column({ type: 'uuid', nullable: true })
    traveller_id: string | null;

    @Column({ name: 'saved_card_id', type: 'uuid', nullable: true })
    saved_card_id: string | null;

    @Column({ name: 'card_brand', type: 'varchar', length: 32, nullable: true })
    card_brand: string | null;

    @Column({ name: 'card_last4', type: 'varchar', length: 4, nullable: true })
    card_last4: string | null;

    @Index('uq_payments_idempotency_key', { unique: true })
    @Column({ type: 'varchar', length: 255, unique: true })
    idempotency_key: string;

    @Column({ type: 'varchar', length: 32, default: 'test-double' })
    provider: string;

    @Index('idx_payments_provider_intent_id')
    @Column({ type: 'varchar', length: 255, nullable: true })
    provider_intent_id: string | null;

    @Column({ type: 'text', nullable: true })
    client_secret: string | null;

    @Column({ type: 'text', nullable: true })
    checkout_url: string | null;

    @Column({ type: 'integer' })
    amount_piasters: number;

    @Column({ type: 'varchar', length: 8, default: 'EGP' })
    currency: string;

    @Index('idx_payments_status')
    @Column({
        type: 'enum',
        enum: PaymentStatus,
        default: PaymentStatus.PENDING,
    })
    status: PaymentStatus;

    @Column({ type: 'text', nullable: true })
    failure_reason: string | null;

    @Column({ type: 'timestamptz', nullable: true })
    expires_at: Date | null;

    @Column({ type: 'timestamptz', nullable: true })
    captured_at: Date | null;

    @Column({ type: 'timestamptz', nullable: true })
    cancelled_at: Date | null;

    @CreateDateColumn({ type: 'timestamptz' })
    created_at: Date;

    @UpdateDateColumn({ type: 'timestamptz' })
    updated_at: Date;
}