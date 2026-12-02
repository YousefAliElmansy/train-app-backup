import {
    Column,
    CreateDateColumn,
    Entity,
    OneToMany,
    PrimaryGeneratedColumn,
    UpdateDateColumn,
} from 'typeorm';
import { BookingPassenger } from './booking-passenger.entity';
import { BookingLeg } from './booking-leg.entity';

export enum BookingStatus {
    DRAFT_INITIATED = 'DRAFT_INITIATED',
    PRICE_LOCKED = 'PRICE_LOCKED',
    SEATS_HELD = 'SEATS_HELD',
    DRAFT = 'DRAFT',
    TERMS_ACCEPTED = 'TERMS_ACCEPTED',
    AWAITING_PAYMENT = 'AWAITING_PAYMENT',
    CONFIRMED = 'CONFIRMED',
    ABANDONED = 'ABANDONED',
    EXPIRED = 'EXPIRED',
    LATE_PAYMENT_REVIEW = 'LATE_PAYMENT_REVIEW',
    CANCELLED = 'CANCELLED',
}

@Entity('bookings')
export class Booking {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column({ name: 'booking_reference', type: 'varchar', length: 20, unique: true })
    bookingReference: string;

    @Column({ name: 'traveller_id', type: 'uuid' })
    travellerId: string;

    @Column({ name: 'idempotency_key', type: 'varchar', length: 128, unique: true })
    idempotencyKey: string;

    @Column({ name: 'hold_id', type: 'uuid', nullable: true })
    holdId: string | null;

    @Column({
        type: 'enum',
        enum: BookingStatus,
        default: BookingStatus.DRAFT_INITIATED,
    })
    status: BookingStatus;

    @Column({ type: 'varchar', length: 3, default: 'EGP' })
    currency: string;

    @Column({ name: 'base_fare_piasters', type: 'int', nullable: true })
    baseFarePiasters: number | null;

    @Column({ name: 'booking_fee_piasters', type: 'int', nullable: true })
    bookingFeePiasters: number | null;

    @Column({ name: 'total_piasters', type: 'int', nullable: true })
    totalPiasters: number | null;

    @Column({ name: 'expires_at', type: 'timestamptz', nullable: true })
    expiresAt: Date | null;

    @Column({ name: 'terms_accepted_at', type: 'timestamptz', nullable: true })
    termsAcceptedAt: Date | null;

    @Column({ name: 'terms_version', type: 'varchar', length: 32, nullable: true })
    termsVersion: string | null;

    @Column({ name: 'terms_ip_address', type: 'varchar', length: 64, nullable: true })
    termsIpAddress: string | null;

    @Column({ name: 'terms_user_agent', type: 'text', nullable: true })
    termsUserAgent: string | null;

    @Column({ name: 'abandoned_at', type: 'timestamptz', nullable: true })
    abandonedAt: Date | null;

    @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
    cancelledAt: Date | null;

    @Column({ name: 'payment_id', type: 'varchar', length: 100, nullable: true })
    paymentId: string | null;

    @Column({ name: 'provider_intent_id', type: 'varchar', length: 120, nullable: true })
    providerIntentId: string | null;

    @Column({ name: 'checkout_url', type: 'text', nullable: true })
    checkoutUrl: string | null;

    @Column({ name: 'late_payment_detected_at', type: 'timestamptz', nullable: true })
    latePaymentDetectedAt: Date | null;

    @OneToMany(() => BookingPassenger, (p) => p.booking, { cascade: true })
    passengers: BookingPassenger[];

    @OneToMany(() => BookingLeg, (l) => l.booking, { cascade: true })
    legs: BookingLeg[];

    @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
    createdAt: Date;

    @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
    updatedAt: Date;
}