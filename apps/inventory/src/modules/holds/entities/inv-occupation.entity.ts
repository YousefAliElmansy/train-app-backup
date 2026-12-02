import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { InvSeat } from '../../seats/entities/inv-seat.entity';
import { InvHold } from './inv-hold.entity';

export type OccupationKind = 'hold' | 'sold';
export type OccupationStatus = 'active' | 'released' | 'expired';

@Entity('inv_occupations')
export class InvOccupation {
    @PrimaryColumn('uuid')
    id: string;

    @Column('uuid')
    trip_id: string;

    @Column('uuid')
    seat_id: string;

    @Column({ type: 'int4range' })
    segment: string;

    @Column('text')
    kind: OccupationKind;

    @Column('text')
    status: OccupationStatus;

    @Column({ type: 'uuid', nullable: true })
    hold_id: string | null;

    @Column('bytea')
    passenger_fp: Buffer;

    @Column('text')
    passenger_masked: string;

    @ManyToOne(() => InvSeat, { onDelete: 'RESTRICT' })
    @JoinColumn({ name: 'seat_id' })
    seat: InvSeat;

    @ManyToOne(() => InvHold, (hold) => hold.occupations, { nullable: true, onDelete: 'CASCADE' })
    @JoinColumn({ name: 'hold_id' })
    hold: InvHold | null;
}