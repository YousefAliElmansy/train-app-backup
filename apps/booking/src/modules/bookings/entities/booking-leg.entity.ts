import {
    Column,
    Entity,
    JoinColumn,
    ManyToOne,
    OneToMany,
    PrimaryGeneratedColumn,
} from 'typeorm';
import { Booking } from './booking.entity';
import { BookingSeatAssignment } from './booking-seat-assignment.entity';

@Entity('booking_legs')
export class BookingLeg {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column({ name: 'booking_id', type: 'uuid' })
    bookingId: string;

    @ManyToOne(() => Booking, (b) => b.legs, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'booking_id' })
    booking: Booking;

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

    @Column({ name: 'unit_price_piasters', type: 'int' })
    unitPricePiasters: number;

    @Column({ name: 'seating_tier', type: 'varchar', length: 32 })
    seatingTier: string;

    @Column({ name: 'split_notice', type: 'jsonb', nullable: true })
    splitNotice: { code: string; messageAr: string; messageEn: string } | null;

    @OneToMany(() => BookingSeatAssignment, (s) => s.leg, { cascade: true })
    seats: BookingSeatAssignment[];
}