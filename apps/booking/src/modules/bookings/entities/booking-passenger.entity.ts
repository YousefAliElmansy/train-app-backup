import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { Booking } from './booking.entity';

@Entity('booking_passengers')
export class BookingPassenger {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column({ name: 'booking_id', type: 'uuid' })
    bookingId: string;

    @Column({ name: 'passenger_index', type: 'int' })
    passengerIndex: number;

    @Column({ name: 'saved_passenger_id', type: 'uuid' })
    savedPassengerId: string;

    @Column({ name: 'first_name', type: 'varchar', length: 100 })
    firstName: string;

    @Column({ name: 'last_name', type: 'varchar', length: 100 })
    lastName: string;

    @Column({ name: 'national_id_encrypted', type: 'text' })
    nationalIdEncrypted: string;

    @Column({ name: 'national_id_fp', type: 'bytea' })
    nationalIdFp: Buffer;

    @Column({ name: 'masked_national_id', type: 'varchar', length: 32 })
    maskedNationalId: string;

    @Column({ name: 'is_self', type: 'boolean', default: false })
    isSelf: boolean;

    @ManyToOne(() => Booking, (booking) => booking.passengers, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'booking_id' })
    booking: Booking;
}