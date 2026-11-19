import { Injectable } from '@nestjs/common';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { EntityManager } from 'typeorm';
import { randomUUID } from 'crypto';
import { ErrorCode } from '@app/common';
import { CatalogAuditLog } from '../entities/catalog-audit-log.entity';
import { SearchTripsValidator } from '../validators/search-trips.validator';

export interface RecordAuditParams {
    actorId: string;
    actorRole?: string;
    action: string;
    entityType: string;
    entityId: string;
    beforeState: Record<string, any> | null;
    afterState: Record<string, any> | null;
    reason: string;
    eventType: string;
    eventPayload: Record<string, any>;
}

@Injectable()
export class OperatorAuditOutboxHelper {
    constructor(private readonly validator: SearchTripsValidator) { }

    assertOperatorRole(actorId: string, actorRole?: string): void {
        const role = (actorRole || '').trim().toUpperCase();
        if (!actorId || (role !== 'OPERATOR' && role !== 'ADMIN')) {
            this.validator.throwRpcError(
                GrpcStatus.PERMISSION_DENIED,
                ErrorCode.FORBIDDEN,
                'Only authorized operators can perform catalog administration actions.',
            );
        }
    }

    async recordAuditAndOutbox(
        manager: EntityManager,
        params: RecordAuditParams,
    ): Promise<CatalogAuditLog> {
        const audit = manager.getRepository(CatalogAuditLog).create({
            actorId: params.actorId,
            actorRole: (params.actorRole || 'OPERATOR').toUpperCase(),
            action: params.action,
            entityType: params.entityType,
            entityId: params.entityId,
            beforeState: params.beforeState,
            afterState: params.afterState,
            reason: params.reason,
        });
        const savedAudit = await manager.getRepository(CatalogAuditLog).save(audit);

        const eventId = params.eventPayload.eventId || randomUUID();
        const correlationId = params.eventPayload.correlationId || randomUUID();

        await manager.query(
            `INSERT INTO outbox_events (
                event_id,
                event_type,
                event_version,
                destination_exchange,
                routing_key,
                aggregate_type,
                aggregate_id,
                aggregate_version,
                payload,
                headers,
                occurred_at,
                status
            ) VALUES (
                $1, $2, 1, 'enr.events', $3, $4, $5, 1, $6::jsonb, $7::jsonb, NOW(), 'pending'
            )`,
            [
                eventId,
                params.eventType,
                params.eventType,
                'CATALOG',
                params.eventPayload.tripId || params.entityId,
                JSON.stringify(params.eventPayload),
                JSON.stringify({
                    correlationId,
                    actorId: params.actorId,
                    source: 'catalog-service',
                }),
            ],
        );

        return savedAudit;
    }
}