import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    CreateDateColumn,
    Index,
} from 'typeorm';

@Entity('catalog_audit_logs')
@Index('IDX_catalog_audit_entity', ['entityType', 'entityId'])
@Index('IDX_catalog_audit_actor', ['actorId', 'createdAt'])
export class CatalogAuditLog {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Column({ name: 'actor_id', type: 'uuid' })
    actorId: string;

    @Column({ name: 'actor_role', type: 'varchar', length: 30, default: 'OPERATOR' })
    actorRole: string;

    @Column({ name: 'action', type: 'varchar', length: 60 })
    action: string; // PUBLISH_TRIP | UPDATE_FARE | CANCEL_TRIP

    @Column({ name: 'entity_type', type: 'varchar', length: 50 })
    entityType: string; // SCHEDULED_TRIP | TRIP_FARE

    @Column({ name: 'entity_id', type: 'uuid' })
    entityId: string;

    @Column({ name: 'before_state', type: 'jsonb', nullable: true })
    beforeState: Record<string, any> | null;

    @Column({ name: 'after_state', type: 'jsonb', nullable: true })
    afterState: Record<string, any> | null;

    @Column({ name: 'reason', type: 'varchar', length: 255, nullable: true })
    reason: string | null;

    @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
    createdAt: Date;
}