import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    ManyToOne,
    OneToMany,
    JoinColumn,
    Unique,
} from 'typeorm';
import { Train } from './train.entity';
import { CoachClass } from './coach-class.entity';
import { Seat } from './seat.entity';

export enum SeatLayoutType {
    TWO_PLUS_ONE = '2+1',
    TWO_PLUS_TWO = '2+2',
}

@Entity('coaches')
@Unique(['trainId', 'coachNumber'])
export class Coach {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column({ name: 'train_id', type: 'uuid' })
    trainId: string;

    @ManyToOne(() => Train, (train) => train.coaches, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'train_id' })
    train: Train;

    @Column({ name: 'coach_class_id', type: 'uuid' })
    coachClassId: string;

    @ManyToOne(() => CoachClass)
    @JoinColumn({ name: 'coach_class_id' })
    coachClass: CoachClass;

    @Column({ name: 'coach_number', type: 'int' })
    coachNumber: number;

    @Column({ name: 'seat_count', type: 'int' })
    seatCount: number;

    @Column({
        name: 'seat_layout',
        type: 'varchar',
        length: 10,
        default: SeatLayoutType.TWO_PLUS_TWO,
    })
    seatLayout: SeatLayoutType;

    @OneToMany(() => Seat, (seat) => seat.coach)
    seats: Seat[];
}