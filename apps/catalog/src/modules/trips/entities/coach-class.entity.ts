import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('coach_classes')
export class CoachClass {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column({ unique: true, length: 30 })
    code: string;

    @Column({ name: 'name_ar', length: 100 })
    nameAr: string;

    @Column({ name: 'name_en', length: 100 })
    nameEn: string;

    @Column({ name: 'display_order', type: 'int', default: 1 })
    displayOrder: number;
}