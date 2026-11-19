import { Injectable } from '@nestjs/common';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource, Not } from 'typeorm';
import { randomUUID } from 'crypto';
import { ErrorCode, FieldErrorCode } from '@app/common';
import { Schedule } from '../../entities/schedule.entity';
import { ScheduledTrip } from '../../entities/scheduled-trip.entity';
import { TripFare } from '../../entities/trip-fare.entity';
import { TripsCacheService } from '../../trips-cache.service';
import { CairoTimeHelper } from '../../helpers/cairo-time.helper';
import { SearchTripsValidator } from '../../validators/search-trips.validator';
import { OperatorAuditOutboxHelper } from '../../helpers/operator-audit-outbox.helper';

@Injectable()
export class PublishTripUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly tripsCache: TripsCacheService,
        private readonly validator: SearchTripsValidator,
        private readonly auditHelper: OperatorAuditOutboxHelper,
    ) { }

    async execute(input: {
        schedule_id: string;
        service_date: string;
        actor_id: string;
        actor_role?: string;
        reason?: string;
        correlation_id?: string;
    }) {
        this.auditHelper.assertOperatorRole(input.actor_id, input.actor_role);
        this.validator.validateUuid(input.schedule_id, 'scheduleId');

        if (!input.service_date || !/^\d{4}-\d{2}-\d{2}$/.test(input.service_date)) {
            this.validator.throwError('serviceDate', FieldErrorCode.FIELD_INVALID_FORMAT, 'serviceDate must be YYYY-MM-DD');
        }
        const { cairoDateStr } = CairoTimeHelper.getNowInfo();
        if (input.service_date < cairoDateStr) {
            this.validator.throwError('serviceDate', FieldErrorCode.FIELD_OUT_OF_RANGE, 'Cannot publish a trip in the past.');
        }

        const reason = (input.reason || '').trim() || 'Schedule published by operator';

        const { savedTrip, savedAudit } = await this.dataSource.transaction(async (manager) => {
            const schedule = await manager.getRepository(Schedule).findOne({ where: { id: input.schedule_id } });
            if (!schedule) {
                this.validator.throwRpcError(GrpcStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Schedule not found.');
            }

            const existing = await manager.getRepository(ScheduledTrip).findOne({
                where: { scheduleId: schedule.id, serviceDate: input.service_date as any },
            });
            if (existing) {
                this.validator.throwError('serviceDate', FieldErrorCode.FIELD_NOT_ALLOWED, `Trip already exists on ${input.service_date}.`);
            }

            const savedTrip = await manager.getRepository(ScheduledTrip).save(
                manager.getRepository(ScheduledTrip).create({
                    scheduleId: schedule.id,
                    trainId: schedule.trainId,
                    serviceDate: input.service_date as any,
                    status: 'SCHEDULED' as any,
                    delayMinutes: 0,
                }),
            );

            const previousTrips = await manager.getRepository(ScheduledTrip).find({
                where: {
                    scheduleId: schedule.id,
                    id: Not(savedTrip.id),
                },
                order: { serviceDate: 'DESC' },
                take: 10,
            });

            for (const prevTrip of previousTrips) {
                const templateFares = await manager.getRepository(TripFare).find({
                    where: { tripId: prevTrip.id },
                });

                if (templateFares.length > 0) {
                    const newFares = templateFares.map((tf) =>
                        manager.getRepository(TripFare).create({
                            tripId: savedTrip.id,
                            originStationId: tf.originStationId,
                            destinationStationId: tf.destinationStationId,
                            coachClassId: tf.coachClassId,
                            pricePiasters: tf.pricePiasters,
                            effectiveFrom: new Date(),
                        }),
                    );
                    await manager.getRepository(TripFare).save(newFares);
                    break;
                }
            }

            const savedAudit = await this.auditHelper.recordAuditAndOutbox(manager, {
                actorId: input.actor_id,
                actorRole: input.actor_role,
                action: 'PUBLISH_TRIP',
                entityType: 'SCHEDULED_TRIP',
                entityId: savedTrip.id,
                beforeState: null,
                afterState: {
                    tripId: savedTrip.id,
                    scheduleId: schedule.id,
                    serviceDate: input.service_date,
                    status: savedTrip.status,
                },
                reason,
                eventType: 'catalog.schedule.published',
                eventPayload: {
                    eventId: randomUUID(),
                    tripId: savedTrip.id,
                    scheduleId: schedule.id,
                    serviceDate: input.service_date,
                    correlationId: input.correlation_id || '',
                },
            });

            return { savedTrip, savedAudit };
        });

        await this.tripsCache.invalidateTagsAndBumpEpochs([`tag:date:${input.service_date}`], []);

        return {
            success: true,
            audit_log_id: savedAudit.id,
            entity_id: savedTrip.id,
            message: `Trip published successfully for ${input.service_date}`,
        };
    }
}