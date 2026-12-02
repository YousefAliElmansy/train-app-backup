import { Column, Entity, OneToMany, PrimaryColumn } from 'typeorm';
import { InvTripStop } from './inv-trip-stop.entity';
import { InvSeat } from './inv-seat.entity';

export type InvTripStatus = 'building' | 'on_sale' | 'closed';

@Entity('inv_trips')
export class InvTrip {
    @PrimaryColumn('uuid')
    trip_id: string;

    @Column({ type: 'int' })
    publication_version: number;

    @Column({ type: 'int' })
    layout_version: number;

    @Column({ type: 'text' })
    status: InvTripStatus;

    @Column({ type: 'bigint', default: 0 })
    availability_seq: string;

    @OneToMany(() => InvTripStop, (stop) => stop.trip)
    stops: InvTripStop[];

    @OneToMany(() => InvSeat, (seat) => seat.trip)
    seats: InvSeat[];
}