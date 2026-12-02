import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, Unique } from 'typeorm';
import { InvTrip } from './inv-trip.entity';

@Entity('inv_seats')
@Unique(['trip_id', 'coach_no', 'seat_no'])
export class InvSeat {
    @PrimaryColumn('uuid')
    id: string;

    @Column('uuid')
    trip_id: string;

    @Column('int')
    coach_no: number;

    @Column({ type: 'varchar', length: 10 })
    seat_no: string;

    @Column({ type: 'varchar', length: 30 })
    class_code: string;

    @Column({ type: 'varchar', length: 10 })
    seat_layout: string; // '2+1' | '2+2'

    @Column('int')
    row_no: number;

    @Column({ type: 'varchar', length: 2 })
    seat_column: string; // 'A' | 'B' | 'C' | 'D'

    @Column({ type: 'varchar', length: 10, nullable: true })
    adjacent_seat_no: string | null;

    @ManyToOne(() => InvTrip, (trip) => trip.seats, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'trip_id' })
    trip: InvTrip;
}