import {
    Column,
    CreateDateColumn,
    Entity,
    OneToMany,
    PrimaryGeneratedColumn,
    UpdateDateColumn,
} from 'typeorm';
import { Coach } from './coach.entity';

export enum TrainType {
    TALGO = 'TALGO',
    VIP = 'VIP',
    SPANISH = 'SPANISH',
    RUSSIAN_AC = 'RUSSIAN_AC',
    SLEEPER = 'SLEEPER',
}

@Entity('trains')
export class Train {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column({ name: 'train_number', unique: true, length: 20 })
    trainNumber: string;

    @Column({
        name: 'train_type',
        type: 'varchar',
        length: 30,
    })
    trainType: TrainType;

    @Column({ name: 'name_ar', length: 100 })
    nameAr: string;

    @Column({ name: 'name_en', length: 100 })
    nameEn: string;

    @Column({ name: 'is_active', type: 'boolean', default: true })
    isActive: boolean;

    @OneToMany(() => Coach, (coach) => coach.train)
    coaches: Coach[];

    @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
    createdAt: Date;

    @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
    updatedAt: Date;
}