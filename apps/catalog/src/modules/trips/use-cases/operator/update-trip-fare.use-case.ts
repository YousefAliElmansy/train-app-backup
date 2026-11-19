import { Injectable } from '@nestjs/common';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource } from 'typeorm';
import { randomUUID } from 'crypto';
import { ErrorCode, FieldErrorCode } from '@app/common';
import { ScheduledTrip } from '../../entities/scheduled-trip.entity';
import { TripFare } from '../../entities/trip-fare.entity';
import { TripsCacheService } from '../../trips-cache.service';
import { CairoTimeHelper } from '../../helpers/cairo-time.helper';
import { SearchTripsValidator } from '../../validators/search-trips.validator';
import { OperatorAuditOutboxHelper } from '../../helpers/operator-audit-outbox.helper';

@Injectable()
export class UpdateTripFareUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly tripsCache: TripsCacheService,
        private readonly validator: SearchTripsValidator,
        private readonly auditHelper: OperatorAuditOutboxHelper,
    ) { }

    async execute(input: {
        trip_id: string;
        coach_class_code: string;
        new_price_piasters: number;
        actor_id: string;
        actor_role?: string;
        reason?: string;
        correlation_id?: string;
    }) {
        this.auditHelper.assertOperatorRole(input.actor_id, input.actor_role);
        this.validator.validateUuid(input.trip_id, 'tripId');

        if (!Number.isInteger(input.new_price_piasters) || input.new_price_piasters <= 0) {
            this.validator.throwError('newPricePiasters', FieldErrorCode.FIELD_OUT_OF_RANGE, 'Price must be > 0 piasters.');
        }

        const classCode = (input.coach_class_code || '').trim().toUpperCase();
        if (!classCode) {
            this.validator.throwError('coachClassCode', FieldErrorCode.FIELD_REQUIRED, 'coachClassCode is required.');
        }

        const reason = (input.reason || '').trim() || 'Fare updated by operator';

        const { targetFare, savedAudit, serviceDate } = await this.dataSource.transaction(async (manager) => {
            const trip = await manager.getRepository(ScheduledTrip).findOne({
                where: { id: input.trip_id },
                relations: ['fares', 'fares.coachClass'],
            });
            if (!trip) {
                this.validator.throwRpcError(GrpcStatus.NOT_FOUND, ErrorCode.TRIP_NOT_FOUND, 'Scheduled trip not found.');
            }
            if (trip.status === 'CANCELLED') {
                this.validator.throwRpcError(GrpcStatus.FAILED_PRECONDITION, ErrorCode.TRIP_CANCELLED, 'Cannot update fare of a cancelled trip.');
            }

            const targetFare = (trip.fares || []).find((f) => f.coachClass?.code?.toUpperCase() === classCode);
            if (!targetFare) {
                this.validator.throwRpcError(GrpcStatus.NOT_FOUND, ErrorCode.NOT_FOUND, `Coach class ${classCode} not found on this trip.`);
            }

            const beforeState = { tripId: trip.id, fareId: targetFare.id, coachClassCode: classCode, pricePiasters: targetFare.pricePiasters };
            targetFare.pricePiasters = input.new_price_piasters;
            await manager.getRepository(TripFare).save(targetFare);

            const afterState = { ...beforeState, pricePiasters: input.new_price_piasters };
            const serviceDate = CairoTimeHelper.formatServiceDate(trip.serviceDate);

            const savedAudit = await this.auditHelper.recordAuditAndOutbox(manager, {
                actorId: input.actor_id,
                actorRole: input.actor_role,
                action: 'UPDATE_FARE',
                entityType: 'TRIP_FARE',
                entityId: targetFare.id,
                beforeState,
                afterState,
                reason,
                eventType: 'catalog.fare.updated',
                eventPayload: { eventId: randomUUID(), tripId: trip.id, serviceDate, coachClassCode: classCode, oldPricePiasters: beforeState.pricePiasters, newPricePiasters: input.new_price_piasters, correlationId: input.correlation_id || '' },
            });

            return { targetFare, savedAudit, serviceDate };
        });

        await this.tripsCache.invalidateTagsAndBumpEpochs(
            [`tag:trip:${input.trip_id}`, `tag:date:${serviceDate}`],
            [this.tripsCache.buildTripEpochKey(input.trip_id)],
        );

        return {
            success: true,
            audit_log_id: savedAudit.id,
            entity_id: targetFare.id,
            message: `Fare for ${classCode} updated to ${input.new_price_piasters} piasters`,
        };
    }
}