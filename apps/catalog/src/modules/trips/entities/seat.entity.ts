import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    ManyToOne,
    JoinColumn,
    Unique,
} from 'typeorm';
import { Coach } from './coach.entity';

export enum SeatPosition {
    WINDOW = 'WINDOW',
    AISLE = 'AISLE',
}

@Entity('seats')
@Unique(['coachId', 'seatNumber'])
export class Seat {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column({ name: 'coach_id', type: 'uuid' })
    coachId: string;

    @ManyToOne(() => Coach, (coach) => coach.seats, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'coach_id' })
    coach: Coach;

    @Column({ name: 'seat_number', type: 'varchar', length: 10 })
    seatNumber: string;

    @Column({ name: 'row_number', type: 'int', default: 1 })
    rowNumber: number;

    @Column({ name: 'seat_column', type: 'varchar', length: 2, default: 'A' })
    seatColumn: string;

    @Column({
        type: 'enum',
        enum: SeatPosition,
        default: SeatPosition.WINDOW,
    })
    position: SeatPosition;

    @Column({
        name: 'adjacent_seat_number',
        type: 'varchar',
        length: 10,
        nullable: true,
    })
    adjacentSeatNumber: string | null;
}