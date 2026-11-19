import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    ManyToOne,
    JoinColumn,
    Unique,
    Index,
} from 'typeorm';
import { Schedule } from './schedule.entity';
import { Station } from '../../stations/entities/station.entity';

@Entity('schedule_stops')
@Unique(['scheduleId', 'stopOrder'])
@Unique(['scheduleId', 'stationId'])
@Index(['stationId', 'stopOrder'])
export class ScheduleStop {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column({ name: 'schedule_id', type: 'uuid' })
    scheduleId: string;

    @ManyToOne(() => Schedule, (schedule) => schedule.stops, {
        onDelete: 'CASCADE',
    })
    @JoinColumn({ name: 'schedule_id' })
    schedule: Schedule;

    @Column({ name: 'station_id', type: 'uuid' })
    stationId: string;

    @ManyToOne(() => Station)
    @JoinColumn({ name: 'station_id' })
    station: Station;

    @Column({ name: 'stop_order', type: 'int' })
    stopOrder: number;

    @Column({ name: 'arrival_time', type: 'time', nullable: true })
    arrivalTime: string | null;

    @Column({ name: 'departure_time', type: 'time', nullable: true })
    departureTime: string | null;

    @Column({ name: 'day_offset', type: 'int', default: 0 })
    dayOffset: number;
}