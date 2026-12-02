import { Column, CreateDateColumn, Entity, OneToMany, PrimaryColumn } from 'typeorm';
import { InvOccupation } from './inv-occupation.entity';

export type InvHoldStatus = 'active' | 'released' | 'expired' | 'confirmed';

@Entity('inv_holds')
export class InvHold {
    @PrimaryColumn('uuid')
    id: string;

    @Column('uuid')
    traveller_id: string;

    @Column({ type: 'text', unique: true })
    idempotency_key: string;

    @Column('text')
    status: InvHoldStatus;

    @Column('timestamptz')
    expires_at: Date;

    @Column({ type: 'boolean', default: false })
    extended_once: boolean;

    @Column({ type: 'text', nullable: true })
    release_reason: string | null;

    @CreateDateColumn({ type: 'timestamptz' })
    created_at: Date;

    @OneToMany(() => InvOccupation, (occ) => occ.hold)
    occupations: InvOccupation[];
}