import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { InvTrip } from './inv-trip.entity';

@Entity('inv_trip_stops')
export class InvTripStop {
    @PrimaryColumn('uuid')
    trip_id: string;

    @PrimaryColumn('int')
    idx: number;

    @Column({ type: 'text' })
    station_id: string;

    @Column({ type: 'timestamptz', nullable: true })
    departs_at: Date | null;

    @ManyToOne(() => InvTrip, (trip) => trip.stops, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'trip_id' })
    trip: InvTrip;
}