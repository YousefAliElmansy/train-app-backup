import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { CatalogAuditLog } from '../../entities/catalog-audit-log.entity';
import { SearchTripsValidator } from '../../validators/search-trips.validator';

@Injectable()
export class GetAuditLogsUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly validator: SearchTripsValidator,
    ) { }

    async execute(input: { entity_id?: string; limit?: number }) {
        const take = input.limit && input.limit > 0 && input.limit <= 100 ? input.limit : 20;
        const qb = this.dataSource
            .getRepository(CatalogAuditLog)
            .createQueryBuilder('log')
            .orderBy('log.createdAt', 'DESC')
            .take(take);

        if (input.entity_id?.trim()) {
            this.validator.validateUuid(input.entity_id.trim(), 'entityId');
            qb.where('log.entityId = :entityId', { entityId: input.entity_id.trim() });
        }

        const logs = await qb.getMany();
        return {
            items: logs.map((l) => ({
                id: l.id,
                actor_id: l.actorId,
                actor_role: l.actorRole,
                action: l.action,
                entity_type: l.entityType,
                entity_id: l.entityId,
                before_state_json: l.beforeState ? JSON.stringify(l.beforeState) : '',
                after_state_json: l.afterState ? JSON.stringify(l.afterState) : '',
                reason: l.reason || '',
                created_at: l.createdAt.toISOString(),
            })),
        };
    }
}