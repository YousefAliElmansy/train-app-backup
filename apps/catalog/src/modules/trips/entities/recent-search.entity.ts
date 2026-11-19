import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    ManyToOne,
    JoinColumn,
    Index,
    Unique,
} from 'typeorm';
import { Station } from '../../stations/entities/station.entity';

@Entity('recent_searches')
@Unique('UQ_recent_searches_user_dedup', [
    'userId',
    'originStationId',
    'destinationStationId',
    'coachClass',
    'isRoundTrip',
    'trainNumber',
])
@Index('IDX_recent_searches_user_searched_at', ['userId', 'searchedAt'])
export class RecentSearch {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column({ name: 'user_id', type: 'uuid' })
    userId: string;

    @Column({ name: 'origin_station_id', type: 'uuid' })
    originStationId: string;

    @ManyToOne(() => Station, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'origin_station_id' })
    originStation: Station;

    @Column({ name: 'destination_station_id', type: 'uuid' })
    destinationStationId: string;

    @ManyToOne(() => Station, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'destination_station_id' })
    destinationStation: Station;

    @Column({ name: 'departure_date', type: 'date' })
    departureDate: string;

    @Column({ name: 'return_date', type: 'date', nullable: true })
    returnDate: string | null;

    @Column({ name: 'is_round_trip', type: 'boolean', default: false })
    isRoundTrip: boolean;

    @Column({ name: 'coach_class', type: 'varchar', length: 30 })
    coachClass: string;

    @Column({ name: 'passengers', type: 'int', default: 1 })
    passengers: number;

    @Column({ name: 'train_number', type: 'varchar', length: 20, default: '' })
    trainNumber: string;

    @Column({
        name: 'searched_at',
        type: 'timestamptz',
        default: () => 'CURRENT_TIMESTAMP',
    })
    searchedAt: Date;
}