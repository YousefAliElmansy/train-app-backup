import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource, EntityManager } from 'typeorm';
import { randomUUID } from 'crypto';
import { OutboxService } from 'libs/outbox/src';
import { Schedule } from '../entities/schedule.entity';
import { ScheduledTrip, TripStatus } from '../entities/scheduled-trip.entity';
import { TripFare } from '../entities/trip-fare.entity';
import { CoachClass } from '../entities/coach-class.entity';
import { CairoTimeHelper } from '../helpers/cairo-time.helper';

@Injectable()
export class TripSchedulerService {
    private readonly logger = new Logger(TripSchedulerService.name);
    private readonly WINDOW_DAYS = 30; // اليوم + 29 يوماً

    constructor(
        private readonly dataSource: DataSource,
        private readonly outboxService: OutboxService,
    ) { }

    @Cron('5 0 * * *', { timeZone: 'Africa/Cairo' })
    async handleDailyTripGeneration(): Promise<void> {
        this.logger.log('Running daily 30-day trip generation job (Africa/Cairo)...');
        const createdCount = await this.generateRollingWindowTrips();
        this.logger.log(`Daily trip generation completed. Newly published trips: ${createdCount}`);
    }

    async generateRollingWindowTrips(): Promise<number> {
        const { cairoDateStr } = CairoTimeHelper.getNowInfo();
        const schedules = await this.dataSource.getRepository(Schedule).find({
            where: { isActive: true },
            relations: ['train', 'train.coaches', 'train.coaches.coachClass', 'train.coaches.seats', 'stops'],
        });

        if (schedules.length === 0) return 0;

        const coachClasses = await this.dataSource.getRepository(CoachClass).find();
        const classByCode = new Map(coachClasses.map((c) => [c.code, c]));

        let newlyCreatedCount = 0;

        for (let dayOffset = 0; dayOffset < this.WINDOW_DAYS; dayOffset++) {
            const serviceDate = CairoTimeHelper.addDays(cairoDateStr, dayOffset);

            for (const schedule of schedules) {
                const created = await this.publishTripIfNotExists(
                    schedule,
                    serviceDate,
                    classByCode,
                );
                if (created) newlyCreatedCount++;
            }
        }

        return newlyCreatedCount;
    }

    private async publishTripIfNotExists(
        schedule: Schedule,
        serviceDate: string,
        classByCode: Map<string, CoachClass>,
    ): Promise<boolean> {
        return this.dataSource.transaction(async (manager: EntityManager) => {
            // Idempotency check داخل الـ Transaction لمنع التكرار تماماً
            const existing = await manager.findOne(ScheduledTrip, {
                where: { scheduleId: schedule.id, serviceDate },
            });
            if (existing) {
                return false;
            }

            const trip = manager.create(ScheduledTrip, {
                scheduleId: schedule.id,
                trainId: schedule.trainId,
                serviceDate,
                status: TripStatus.SCHEDULED,
                delayMinutes: 0,
            });
            const savedTrip = await manager.save(ScheduledTrip, trip);

            // توليد أسعار المقاطع بالقروش الصحيحة مع effective_from
            const effectiveFrom = new Date();
            const sortedStops = [...(schedule.stops || [])].sort(
                (a, b) => a.stopOrder - b.stopOrder,
            );

            const trainClassIds = Array.from(
                new Set((schedule.train?.coaches || []).map((c) => c.coachClassId)),
            );

            const faresToInsert: TripFare[] = [];
            for (let i = 0; i < sortedStops.length; i++) {
                for (let j = i + 1; j < sortedStops.length; j++) {
                    const stopDistance = j - i;
                    for (const classId of trainClassIds) {
                        const cls = coachClassById(classByCode, classId);
                        const basePerHopPiasters =
                            cls?.code === 'FIRST_AC'
                                ? 9000
                                : cls?.code === 'SECOND_AC'
                                    ? 6000
                                    : 4000;

                        faresToInsert.push(
                            manager.create(TripFare, {
                                tripId: savedTrip.id,
                                coachClassId: classId,
                                originStationId: sortedStops[i].stationId,
                                destinationStationId: sortedStops[j].stationId,
                                pricePiasters: basePerHopPiasters * stopDistance,
                                effectiveFrom,
                            }),
                        );
                    }
                }
            }

            if (faresToInsert.length > 0) {
                await manager.save(TripFare, faresToInsert);
            }

            // كتابة حدث نشر الرحلة في Outbox ضمن نفس الـ Transaction لتجهيز Inventory في Sprint 3
            await this.outboxService.emit(manager, {
                eventType: 'catalog.trip.published',
                eventVersion: 1,
                exchange: 'enr.events',
                routingKey: 'catalog.trip.published',
                aggregateType: 'ScheduledTrip',
                aggregateId: savedTrip.id,
                aggregateVersion: 1,
                headers: {
                    correlationId: randomUUID(),
                    source: 'catalog-service',
                },
                payload: {
                    tripId: savedTrip.id,
                    scheduleId: schedule.id,
                    trainId: schedule.trainId,
                    trainNumber: schedule.train?.trainNumber,
                    serviceDate,
                    stops: sortedStops.map((s) => ({
                        stationId: s.stationId,
                        stopOrder: s.stopOrder,
                        arrivalTime: s.arrivalTime,
                        departureTime: s.departureTime,
                        dayOffset: s.dayOffset,
                    })),
                    coaches: (schedule.train?.coaches || []).map((coach) => ({
                        coachId: coach.id,
                        coachNumber: coach.coachNumber,
                        coachClassId: coach.coachClassId,
                        coachClassCode: coach.coachClass?.code,
                        seatLayout: coach.seatLayout,
                        seatCount: coach.seatCount,
                        seats: (coach.seats || []).map((seat) => ({
                            seatId: seat.id,
                            seatNumber: seat.seatNumber,
                            rowNumber: seat.rowNumber,
                            seatColumn: seat.seatColumn,
                            position: seat.position,
                            adjacentSeatNumber: seat.adjacentSeatNumber,
                        })),
                    })),
                },
            });

            return true;
        });
    }
}

function coachClassById(
    map: Map<string, CoachClass>,
    id: string,
): CoachClass | undefined {
    for (const cls of map.values()) {
        if (cls.id === id) return cls;
    }
    return undefined;
}