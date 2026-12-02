import {
    Column,
    CreateDateColumn,
    Entity,
    JoinColumn,
    ManyToOne,
    PrimaryGeneratedColumn,
    UpdateDateColumn,
} from 'typeorm';
import { Booking } from './booking.entity';

export enum SagaStepStatus {
    PENDING = 'PENDING',
    COMPLETED = 'COMPLETED',
    FAILED = 'FAILED',
}

@Entity('booking_saga_steps')
export class BookingSagaStep {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column({ name: 'booking_id', type: 'uuid' })
    bookingId: string;

    @ManyToOne(() => Booking, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'booking_id' })
    booking: Booking;

    @Column({ name: 'step_name', type: 'varchar', length: 64 })
    stepName: string;

    @Column({ name: 'idempotency_key', type: 'varchar', length: 160, unique: true })
    idempotencyKey: string;

    @Column({ type: 'enum', enum: SagaStepStatus, default: SagaStepStatus.PENDING })
    status: SagaStepStatus;

    @Column({ type: 'int', default: 0 })
    attempts: number;

    @Column({ type: 'jsonb', nullable: true })
    payload: Record<string, any> | null;

    @Column({ name: 'last_error', type: 'text', nullable: true })
    lastError: string | null;

    @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
    createdAt: Date;

    @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
    updatedAt: Date;
}