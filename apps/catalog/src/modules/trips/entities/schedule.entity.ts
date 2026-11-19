import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    ManyToOne,
    OneToMany,
    JoinColumn,
} from 'typeorm';
import { Train } from './train.entity';
import { ScheduleStop } from './schedule-stop.entity';
import { ScheduledTrip } from './scheduled-trip.entity';

@Entity('schedules')
export class Schedule {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column({ name: 'train_id', type: 'uuid' })
    trainId: string;

    @ManyToOne(() => Train, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'train_id' })
    train: Train;

    @Column({ name: 'is_active', type: 'boolean', default: true })
    isActive: boolean;

    @OneToMany(() => ScheduleStop, (stop) => stop.schedule)
    stops: ScheduleStop[];

    @OneToMany(() => ScheduledTrip, (trip) => trip.schedule)
    trips: ScheduledTrip[];
}