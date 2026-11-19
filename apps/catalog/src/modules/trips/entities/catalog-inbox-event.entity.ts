import { Entity, PrimaryColumn, Column } from 'typeorm';

@Entity('catalog_inbox_events')
export class CatalogInboxEvent {
    @PrimaryColumn({ name: 'event_id', type: 'varchar', length: 128 })
    eventId: string;

    @Column({ name: 'event_type', type: 'varchar', length: 100 })
    eventType: string;

    @Column({
        name: 'processed_at',
        type: 'timestamptz',
        default: () => 'CURRENT_TIMESTAMP',
    })
    processedAt: Date;
}