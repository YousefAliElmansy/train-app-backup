import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    ManyToOne,
    JoinColumn,
    Index,
    Unique,
} from 'typeorm';
import { ScheduledTrip } from './scheduled-trip.entity';
import { CoachClass } from './coach-class.entity';
import { Station } from '../../stations/entities/station.entity';

@Entity('trip_fares')
@Unique([
    'tripId',
    'coachClassId',
    'originStationId',
    'destinationStationId',
    'effectiveFrom',
])
@Index(['tripId', 'originStationId', 'destinationStationId', 'effectiveFrom'])
export class TripFare {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column({ name: 'trip_id', type: 'uuid' })
    tripId: string;

    @ManyToOne(() => ScheduledTrip, (trip) => trip.fares, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'trip_id' })
    trip: ScheduledTrip;

    @Column({ name: 'coach_class_id', type: 'uuid' })
    coachClassId: string;

    @ManyToOne(() => CoachClass)
    @JoinColumn({ name: 'coach_class_id' })
    coachClass: CoachClass;

    @Column({ name: 'origin_station_id', type: 'uuid' })
    originStationId: string;

    @ManyToOne(() => Station)
    @JoinColumn({ name: 'origin_station_id' })
    originStation: Station;

    @Column({ name: 'destination_station_id', type: 'uuid' })
    destinationStationId: string;

    @ManyToOne(() => Station)
    @JoinColumn({ name: 'destination_station_id' })
    destinationStation: Station;

    @Column({ name: 'price_piasters', type: 'int' })
    pricePiasters: number;

    @Column({
        name: 'effective_from',
        type: 'timestamptz',
        default: () => 'CURRENT_TIMESTAMP',
    })
    effectiveFrom: Date;
}