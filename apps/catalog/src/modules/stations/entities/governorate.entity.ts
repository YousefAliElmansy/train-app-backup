import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    OneToMany,
    CreateDateColumn,
    UpdateDateColumn,
} from 'typeorm';
import { Station } from './station.entity';

@Entity('governorates')
export class Governorate {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column({ type: 'varchar', length: 20, unique: true })
    code: string;

    @Column({ type: 'text' })
    name_ar: string;

    @Column({ type: 'text' })
    name_en: string;

    @Column({ type: 'text' })
    normalized_name_ar: string;

    @Column({ type: 'text' })
    normalized_name_en: string;

    @Column({ type: 'int', default: 0 })
    display_order: number;

    @OneToMany(() => Station, (station) => station.governorate)
    stations: Station[];

    @CreateDateColumn({ type: 'timestamptz' })
    created_at: Date;

    @UpdateDateColumn({ type: 'timestamptz' })
    updated_at: Date;
}