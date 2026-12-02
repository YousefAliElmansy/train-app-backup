import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { BookingLeg } from './booking-leg.entity';

@Entity('booking_seat_assignments')
export class BookingSeatAssignment {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column({ name: 'leg_id', type: 'uuid' })
    legId: string;

    @ManyToOne(() => BookingLeg, (l) => l.seats, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'leg_id' })
    leg: BookingLeg;

    @Column({ name: 'passenger_index', type: 'int' })
    passengerIndex: number;

    @Column({ name: 'seat_id', type: 'uuid' })
    seatId: string;

    @Column({ name: 'coach_no', type: 'int' })
    coachNo: number;

    @Column({ name: 'seat_no', type: 'varchar', length: 16 })
    seatNo: string;

    @Column({ name: 'class_code', type: 'varchar', length: 32 })
    classCode: string;

    @Column({ name: 'unit_price_piasters', type: 'int' })
    unitPricePiasters: number;
}