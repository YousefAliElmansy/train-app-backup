import { Injectable } from '@nestjs/common';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource } from 'typeorm';
import { ErrorCode, FieldErrorCode } from '@app/common';
import { ScheduledTrip } from '../entities/scheduled-trip.entity';
import { ScheduleStop } from '../entities/schedule-stop.entity';
import { TripsCacheService } from '../trips-cache.service';
import { CairoTimeHelper } from '../helpers/cairo-time.helper';
import { SearchTripsValidator } from '../validators/search-trips.validator';
import { GetTripStopsInput } from '../types/trips.types';


@Injectable()
export class GetTripStopsUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly tripsCache: TripsCacheService,
        private readonly validator: SearchTripsValidator,
    ) { }

    async execute(input: GetTripStopsInput) {
        const lang = this.validator.validateLanguage(input.language);
        this.validator.validateUuid(input.trip_id, 'tripId');
        this.validator.validateUuid(input.origin_station_id, 'originStationId');
        this.validator.validateUuid(input.destination_station_id, 'destinationStationId');

        const cacheKey = `catalog:v1:trip-stops:${input.trip_id}:${input.origin_station_id}:${input.destination_station_id}:${lang}`;

        return this.tripsCache.getOrLoad(
            {
                key: cacheKey,
                epochKey: this.tripsCache.buildTripEpochKey(input.trip_id),
                tags: [
                    `tag:trip:${input.trip_id}`,
                    `tag:station:${input.origin_station_id}`,
                    `tag:station:${input.destination_station_id}`,
                ],
                ttlSeconds: 1800,
            },
            async () => {
                const trip = await this.dataSource.getRepository(ScheduledTrip).findOne({
                    where: { id: input.trip_id },
                    relations: ['train'],
                });
                if (!trip) {
                    this.validator.throwRpcError(
                        GrpcStatus.NOT_FOUND,
                        ErrorCode.TRIP_NOT_FOUND,
                        'Scheduled trip not found',
                    );
                }

                const allStops = await this.dataSource
                    .getRepository(ScheduleStop)
                    .createQueryBuilder('stop')
                    .innerJoinAndSelect('stop.station', 'station')
                    .where('stop.scheduleId = :scheduleId', { scheduleId: trip.scheduleId })
                    .orderBy('stop.stopOrder', 'ASC')
                    .getMany();

                const boardStop = allStops.find((s) => s.stationId === input.origin_station_id);
                const alightStop = allStops.find((s) => s.stationId === input.destination_station_id);
                if (!boardStop || !alightStop || boardStop.stopOrder >= alightStop.stopOrder) {
                    this.validator.throwError(
                        'destinationStationId',
                        FieldErrorCode.FIELD_NOT_ALLOWED,
                        'Invalid origin/destination stations for this trip',
                    );
                }

                const serviceDate = CairoTimeHelper.formatServiceDate(trip.serviceDate);
                const segmentStops = allStops.filter(
                    (s) => s.stopOrder >= boardStop.stopOrder && s.stopOrder <= alightStop.stopOrder,
                );

                return {
                    trip_id: trip.id,
                    train_number: trip.train.trainNumber,
                    train_type: trip.train.trainType,
                    intermediate_stops_count: Math.max(0, segmentStops.length - 2),
                    stops: segmentStops.map((s) => ({
                        station_id: s.stationId,
                        station_code: s.station.code,
                        station_name: lang === 'en' ? s.station.name_en : s.station.name_ar,
                        city: lang === 'en' ? s.station.city_en : s.station.city_ar,
                        stop_order: s.stopOrder,
                        arrival_time: s.stopOrder === boardStop.stopOrder ? '' : (s.arrivalTime?.slice(0, 5) || ''),
                        departure_time: s.stopOrder === alightStop.stopOrder ? '' : (s.departureTime?.slice(0, 5) || ''),
                        stop_date: CairoTimeHelper.addDays(serviceDate, s.dayOffset),
                        day_offset: s.dayOffset - boardStop.dayOffset,
                        is_boarding_stop: s.stopOrder === boardStop.stopOrder,
                        is_alighting_stop: s.stopOrder === alightStop.stopOrder,
                    })),
                };
            },
        );
    }
}