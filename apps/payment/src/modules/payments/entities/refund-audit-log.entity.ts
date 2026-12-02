import {
    Column,
    CreateDateColumn,
    Entity,
    Index,
    PrimaryGeneratedColumn,
} from 'typeorm';

export enum RefundActorType {
    SYSTEM = 'system',
    TRAVELLER = 'traveller',
    OPERATOR = 'operator',
    WEBHOOK = 'webhook',
}

@Entity('refund_audit_logs')
export class RefundAuditLog {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Index('idx_refund_audit_logs_refund_id')
    @Column({ type: 'uuid' })
    refund_id: string;

    @Column({
        type: 'varchar',
        length: 32,
        default: RefundActorType.SYSTEM,
    })
    actor_type: RefundActorType | string;

    @Column({ type: 'varchar', length: 128, nullable: true })
    actor_id: string | null;

    @Column({ type: 'varchar', length: 32, nullable: true })
    from_status: string | null;

    @Column({ type: 'varchar', length: 32 })
    to_status: string;

    @Column({ type: 'varchar', length: 255, nullable: true })
    provider_refund_id: string | null;

    @Column({ type: 'text', nullable: true })
    note: string | null;

    @Column({ type: 'jsonb', nullable: true })
    metadata: Record<string, unknown> | null;

    @CreateDateColumn({ type: 'timestamptz' })
    created_at: Date;
}