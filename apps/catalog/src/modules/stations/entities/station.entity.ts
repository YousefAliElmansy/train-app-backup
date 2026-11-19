import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    ManyToOne,
    JoinColumn,
    Index,
    CreateDateColumn,
    UpdateDateColumn,
} from 'typeorm';
import { Governorate } from './governorate.entity';

@Entity('stations')
@Index('idx_stations_governorate_active', ['governorate_id', 'is_active'])
export class Station {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column({ type: 'varchar', length: 10, unique: true })
    code: string;

    @Column({ type: 'uuid' })
    governorate_id: string;

    @ManyToOne(() => Governorate, (gov) => gov.stations, { onDelete: 'RESTRICT' })
    @JoinColumn({ name: 'governorate_id' })
    governorate: Governorate;

    @Column({ type: 'text' })
    name_ar: string;

    @Column({ type: 'text' })
    name_en: string;

    @Column({ type: 'text' })
    city_ar: string;

    @Column({ type: 'text' })
    city_en: string;

    @Column({ type: 'text' })
    normalized_name_ar: string;

    @Column({ type: 'text' })
    normalized_name_en: string;

    @Column({ type: 'text' })
    normalized_city_ar: string;

    @Column({ type: 'text' })
    normalized_city_en: string;

    @Column({ type: 'jsonb', default: () => "'[]'" })
    aliases: string[];

    @Column({ type: 'boolean', default: true })
    is_active: boolean;

    @CreateDateColumn({ type: 'timestamptz' })
    created_at: Date;

    @UpdateDateColumn({ type: 'timestamptz' })
    updated_at: Date;
}