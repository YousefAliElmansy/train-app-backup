import { Injectable } from '@nestjs/common';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource } from 'typeorm';
import { randomUUID } from 'crypto';
import { ErrorCode, FieldErrorCode } from '@app/common';
import { ScheduledTrip } from '../../entities/scheduled-trip.entity';
import { TripsCacheService } from '../../trips-cache.service';
import { CairoTimeHelper } from '../../helpers/cairo-time.helper';
import { SearchTripsValidator } from '../../validators/search-trips.validator';
import { OperatorAuditOutboxHelper } from '../../helpers/operator-audit-outbox.helper';

@Injectable()
export class CancelTripUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly tripsCache: TripsCacheService,
        private readonly validator: SearchTripsValidator,
        private readonly auditHelper: OperatorAuditOutboxHelper,
    ) { }

    async execute(input: {
        trip_id: string;
        actor_id: string;
        actor_role?: string;
        reason?: string;
        correlation_id?: string;
    }) {
        this.auditHelper.assertOperatorRole(input.actor_id, input.actor_role);
        this.validator.validateUuid(input.trip_id, 'tripId');

        const reason = (input.reason || '').trim();
        if (reason.length < 3) {
            this.validator.throwError('reason', FieldErrorCode.FIELD_TOO_SHORT, 'Cancellation reason must be at least 3 characters.');
        }

        const { trip, savedAudit, serviceDate } = await this.dataSource.transaction(async (manager) => {
            const trip = await manager.getRepository(ScheduledTrip).findOne({ where: { id: input.trip_id } });
            if (!trip) {
                this.validator.throwRpcError(GrpcStatus.NOT_FOUND, ErrorCode.TRIP_NOT_FOUND, 'Scheduled trip not found.');
            }
            if (trip.status === 'CANCELLED') {
                this.validator.throwRpcError(GrpcStatus.FAILED_PRECONDITION, ErrorCode.TRIP_CANCELLED, 'Trip is already cancelled.');
            }

            const beforeState = { tripId: trip.id, status: trip.status };
            trip.status = 'CANCELLED' as any;
            await manager.getRepository(ScheduledTrip).save(trip);

            const serviceDate = CairoTimeHelper.formatServiceDate(trip.serviceDate);
            const savedAudit = await this.auditHelper.recordAuditAndOutbox(manager, {
                actorId: input.actor_id,
                actorRole: input.actor_role,
                action: 'CANCEL_TRIP',
                entityType: 'SCHEDULED_TRIP',
                entityId: trip.id,
                beforeState,
                afterState: { tripId: trip.id, status: 'CANCELLED' },
                reason,
                eventType: 'catalog.trip.cancelled',
                eventPayload: { eventId: randomUUID(), tripId: trip.id, serviceDate, reason, correlationId: input.correlation_id || '' },
            });

            return { trip, savedAudit, serviceDate };
        });

        await this.tripsCache.invalidateTagsAndBumpEpochs(
            [`tag:trip:${input.trip_id}`, `tag:date:${serviceDate}`],
            [this.tripsCache.buildTripEpochKey(input.trip_id)],
        );

        return {
            success: true,
            audit_log_id: savedAudit.id,
            entity_id: trip.id,
            message: 'Trip cancelled successfully',
        };
    }
}