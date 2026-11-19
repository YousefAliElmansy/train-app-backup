import { Injectable } from '@nestjs/common';
import { DataSource, LessThanOrEqual } from 'typeorm';
import { ScheduledTrip, TripStatus } from '../entities/scheduled-trip.entity';
import { Station } from '../../stations/entities/station.entity';
import { TripFare } from '../entities/trip-fare.entity';
import { Coach } from '../entities/coach.entity';
import { ScheduleStop } from '../entities/schedule-stop.entity';

@Injectable()
export class TripsQueryRepository {
    constructor(private readonly dataSource: DataSource) { }

    async findActiveStation(stationId: string): Promise<Station | null> {
        return this.dataSource
            .getRepository(Station)
            .findOne({ where: { id: stationId, is_active: true } });
    }

    async findCandidateTrips(params: {
        originStationId: string;
        destinationStationId: string;
        startDate: string;
        endDate: string;
        trainType?: string;
    }): Promise<ScheduledTrip[]> {
        const qb = this.dataSource
            .getRepository(ScheduledTrip)
            .createQueryBuilder('trip')
            .innerJoinAndSelect('trip.train', 'train')
            .innerJoinAndSelect('train.coaches', 'coach')
            .innerJoinAndSelect('coach.coachClass', 'coachClass')
            .innerJoinAndSelect('trip.schedule', 'schedule')
            .innerJoinAndSelect('schedule.stops', 'stop')
            .innerJoin(
                'schedule_stops',
                'originStop',
                'originStop.schedule_id = schedule.id AND originStop.station_id = :originStationId',
                { originStationId: params.originStationId },
            )
            .innerJoin(
                'schedule_stops',
                'destStop',
                'destStop.schedule_id = schedule.id AND destStop.station_id = :destStationId',
                { destStationId: params.destinationStationId },
            )
            .leftJoinAndSelect(
                'trip.fares',
                'fare',
                'fare.originStationId = :fareOriginId AND fare.destinationStationId = :fareDestId',
                {
                    fareOriginId: params.originStationId,
                    fareDestId: params.destinationStationId,
                },
            )
            .leftJoinAndSelect('fare.coachClass', 'fareClass')
            .where('trip.serviceDate BETWEEN :startDate AND :endDate', {
                startDate: params.startDate,
                endDate: params.endDate,
            })
            .andWhere('trip.status IN (:...allowedStatuses)', {
                allowedStatuses: [TripStatus.SCHEDULED, TripStatus.DELAYED],
            })
            .andWhere('schedule.isActive = true')
            .andWhere('train.isActive = true')
            .andWhere('originStop.stop_order < destStop.stop_order');

        if (params.trainType) {
            qb.andWhere('train.trainType = :trainType', {
                trainType: params.trainType.toUpperCase(),
            });
        }

        return qb.getMany();
    }

    findTripWithTrainById(tripId: string) {
        return this.dataSource
            .getRepository(ScheduledTrip)
            .createQueryBuilder('trip')
            .innerJoinAndSelect('trip.train', 'train')
            .where('trip.id = :tripId', { tripId })
            .getOne();
    }

    findTripDetailsGraph(params: {
        tripId: string;
        scheduleId: string;
        trainId: string;
        originStationId?: string;
        destinationStationId?: string;
    }) {
        const hasSegment = Boolean(params.originStationId && params.destinationStationId);
        return Promise.all([
            this.dataSource
                .getRepository(ScheduleStop)
                .createQueryBuilder('stop')
                .innerJoinAndSelect('stop.station', 'station')
                .where('stop.scheduleId = :scheduleId', { scheduleId: params.scheduleId })
                .orderBy('stop.stopOrder', 'ASC')
                .getMany(),

            this.dataSource
                .getRepository(Coach)
                .createQueryBuilder('coach')
                .innerJoinAndSelect('coach.coachClass', 'coachClass')
                .leftJoinAndSelect('coach.seats', 'seat')
                .where('coach.trainId = :trainId', { trainId: params.trainId })
                .orderBy('coach.coachNumber', 'ASC')
                .getMany(),

            hasSegment
                ? this.dataSource.getRepository(TripFare).find({
                    where: {
                        tripId: params.tripId,
                        originStationId: params.originStationId,
                        destinationStationId: params.destinationStationId,
                        effectiveFrom: LessThanOrEqual(new Date()),
                    },
                    order: { effectiveFrom: 'ASC' },
                })
                : Promise.resolve([]),
        ]);
    }

    findTripWithStopsById(tripId: string) {
        return this.dataSource.getRepository(ScheduledTrip).findOne({
            where: { id: tripId },
            relations: ['schedule', 'schedule.stops'],
        });
    }
}