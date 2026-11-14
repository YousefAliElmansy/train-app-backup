import { Entity, PrimaryColumn, CreateDateColumn, Index } from 'typeorm';

@Entity('processed_events')
@Index('idx_processed_events_processed_at', ['processed_at'])
export class ProcessedEvent {
    @PrimaryColumn({ type: 'uuid' })
    event_id: string;

    @PrimaryColumn({ type: 'varchar', length: 100 })
    handler_name: string;

    @CreateDateColumn({ type: 'timestamptz' })
    processed_at: Date;
}