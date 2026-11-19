import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    ManyToOne,
    OneToMany,
    JoinColumn,
    Unique,
    Index,
} from 'typeorm';
import { Schedule } from './schedule.entity';
import { Train } from './train.entity';
import { TripFare } from './trip-fare.entity';

export enum TripStatus {
    SCHEDULED = 'SCHEDULED',
    DELAYED = 'DELAYED',
    CANCELLED = 'CANCELLED',
    COMPLETED = 'COMPLETED',
}

@Entity('scheduled_trips')
@Unique(['scheduleId', 'serviceDate'])
@Index(['serviceDate', 'status'])
export class ScheduledTrip {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column({ name: 'schedule_id', type: 'uuid' })
    scheduleId: string;

    @ManyToOne(() => Schedule, (schedule) => schedule.trips, {
        onDelete: 'CASCADE',
    })
    @JoinColumn({ name: 'schedule_id' })
    schedule: Schedule;

    @Column({ name: 'train_id', type: 'uuid' })
    trainId: string;

    @ManyToOne(() => Train)
    @JoinColumn({ name: 'train_id' })
    train: Train;

    @Column({ name: 'service_date', type: 'date' })
    serviceDate: string;

    @Column({
        type: 'enum',
        enum: TripStatus,
        default: TripStatus.SCHEDULED,
    })
    status: TripStatus;

    @Column({ name: 'delay_minutes', type: 'int', default: 0 })
    delayMinutes: number;

    @OneToMany(() => TripFare, (fare) => fare.trip)
    fares: TripFare[];
}