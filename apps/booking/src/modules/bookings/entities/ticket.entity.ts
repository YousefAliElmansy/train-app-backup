import {
    Column,
    CreateDateColumn,
    Entity,
    Index,
    JoinColumn,
    ManyToOne,
    PrimaryGeneratedColumn,
    UpdateDateColumn,
} from 'typeorm';
import { Booking } from './booking.entity';
import { BookingLeg } from './booking-leg.entity';
import { BookingPassenger } from './booking-passenger.entity';

export enum TicketStatus {
    ISSUED = 'ISSUED',
    USED = 'USED',
    CANCELLED = 'CANCELLED',
}

export enum TicketRefundStatus {
    NONE = 'NONE',
    PENDING = 'PENDING',
    REFUNDED = 'REFUNDED',
}

export interface TicketQrPayload {
    ticketNumber: string;
    bookingReference: string;
    bookingId: string;
    legIndex: number;
    passengerIndex: number;
    tripId: string;
    trainNumber: string;
    originStationId: string;
    destinationStationId: string;
    departureDate: string;
    departureTime: string;
    coachNumber: number | null;
    seatNumber: string | null;
    issuedAt: string;
}

@Entity('tickets')
@Index('UQ_tickets_leg_passenger', ['bookingLegId', 'bookingPassengerId'], { unique: true })
export class Ticket {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column({ name: 'ticket_number', type: 'varchar', length: 32, unique: true })
    ticketNumber: string;

    @Column({ name: 'booking_id', type: 'uuid' })
    @Index('IDX_tickets_booking_id')
    bookingId: string;

    @ManyToOne(() => Booking, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'booking_id' })
    booking: Booking;

    @Column({ name: 'booking_leg_id', type: 'uuid' })
    bookingLegId: string;

    @ManyToOne(() => BookingLeg, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'booking_leg_id' })
    bookingLeg: BookingLeg;

    @Column({ name: 'booking_passenger_id', type: 'uuid' })
    bookingPassengerId: string;

    @ManyToOne(() => BookingPassenger, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'booking_passenger_id' })
    bookingPassenger: BookingPassenger;

    @Column({ name: 'traveller_id', type: 'uuid' })
    @Index('IDX_tickets_traveller_id')
    travellerId: string;

    @Column({ name: 'booking_reference', type: 'varchar', length: 20 })
    bookingReference: string;

    @Column({
        type: 'enum',
        enum: TicketStatus,
        default: TicketStatus.ISSUED,
    })
    status: TicketStatus;

    // --- Snapshot Passenger ---
    @Column({ name: 'passenger_index', type: 'int' })
    passengerIndex: number;

    @Column({ name: 'passenger_first_name', type: 'varchar', length: 100 })
    passengerFirstName: string;

    @Column({ name: 'passenger_last_name', type: 'varchar', length: 100 })
    passengerLastName: string;

    @Column({ name: 'masked_national_id', type: 'varchar', length: 32 })
    maskedNationalId: string;

    // --- Snapshot Trip and Seats ---
    @Column({ name: 'leg_index', type: 'int' })
    legIndex: number;

    @Column({ name: 'trip_id', type: 'uuid' })
    tripId: string;

    @Column({ name: 'train_number', type: 'varchar', length: 32 })
    trainNumber: string;

    @Column({ name: 'train_type', type: 'varchar', length: 64 })
    trainType: string;

    @Column({ name: 'origin_station_id', type: 'uuid' })
    originStationId: string;

    @Column({ name: 'origin_station_name', type: 'varchar', length: 150 })
    originStationName: string;

    @Column({ name: 'destination_station_id', type: 'uuid' })
    destinationStationId: string;

    @Column({ name: 'destination_station_name', type: 'varchar', length: 150 })
    destinationStationName: string;

    @Column({ name: 'departure_date', type: 'varchar', length: 16 })
    departureDate: string;

    @Column({ name: 'departure_time', type: 'varchar', length: 16 })
    departureTime: string;

    @Column({ name: 'arrival_time', type: 'varchar', length: 16 })
    arrivalTime: string;

    @Column({ name: 'class_code', type: 'varchar', length: 32 })
    classCode: string;

    @Column({ name: 'class_name', type: 'varchar', length: 100 })
    className: string;

    @Column({ name: 'fare_piasters', type: 'int' })
    farePiasters: number;

    @Column({ name: 'fee_share_piasters', type: 'int', default: 0 })
    feeSharePiasters: number;

    @Column({ name: 'coach_number', type: 'int', nullable: true })
    coachNumber: number | null;

    @Column({ name: 'seat_number', type: 'varchar', length: 24, nullable: true })
    seatNumber: string | null;

    // --- QR Payload & HMAC-SHA256 Signature ---
    @Column({ name: 'qr_payload', type: 'jsonb' })
    qrPayload: TicketQrPayload;

    @Column({ name: 'qr_signature', type: 'varchar', length: 128 })
    qrSignature: string;

    @Column({ name: 'issued_at', type: 'timestamptz' })
    issuedAt: Date;

    @Column({ name: 'used_at', type: 'timestamptz', nullable: true })
    usedAt: Date | null;

    // --- Cancellation & Refund Tracking (BOOK-4 & PAY-3) ---
    @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
    cancelledAt: Date | null;

    @Column({
        name: 'refund_status',
        type: 'enum',
        enum: TicketRefundStatus,
        default: TicketRefundStatus.NONE,
    })
    refundStatus: TicketRefundStatus;

    @Column({ name: 'refund_amount_piasters', type: 'int', nullable: true })
    refundAmountPiasters: number | null;

    @Column({ name: 'refund_date_cairo', type: 'varchar', length: 32, nullable: true })
    refundDateCairo: string | null;

    @Column({ name: 'refund_delay_code', type: 'varchar', length: 64, nullable: true })
    refundDelayCode: string | null;

    @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
    createdAt: Date;

    @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
    updatedAt: Date;
}