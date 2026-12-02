import { Injectable } from '@nestjs/common';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode, FieldErrorCode } from '@app/common';
import { TripsCacheService } from '../trips-cache.service';
import { SearchTripsValidator } from '../validators/search-trips.validator';
import { TripsQueryRepository } from '../repositories/trips-query.repository';
import { TripSearchMapper } from '../helpers/trip-search.mapper';
import { GetTripDetailsInput } from '../types/trips.types';


@Injectable()
export class GetTripDetailsUseCase {
    constructor(
        private readonly tripsRepo: TripsQueryRepository,
        private readonly tripsCache: TripsCacheService,
        private readonly validator: SearchTripsValidator,
    ) { }

    async execute(input: GetTripDetailsInput) {
        const lang = this.validator.validateLanguage(input.language);
        this.validateInputs(input);

        const tags = [`tag:trip:${input.trip_id}`];
        if (input.origin_station_id) {
            tags.push(`tag:station:${input.origin_station_id}`);
        }
        if (input.destination_station_id) {
            tags.push(`tag:station:${input.destination_station_id}`);
        }

        return this.tripsCache.getOrLoad(
            {
                key: this.tripsCache.buildTripDetailsKey({
                    tripId: input.trip_id,
                    originStationId: input.origin_station_id,
                    destinationStationId: input.destination_station_id,
                    language: lang,
                }),
                epochKey: this.tripsCache.buildTripEpochKey(input.trip_id),
                tags,
            },
            async () => {
                const trip = await this.tripsRepo.findTripWithTrainById(input.trip_id);
                if (!trip) {
                    this.validator.throwRpcError(GrpcStatus.NOT_FOUND, ErrorCode.TRIP_NOT_FOUND, 'Scheduled trip not found');
                }

                const hasSegment = Boolean(input.origin_station_id && input.destination_station_id);
                const [stopsList, coachesList, faresList] = await this.tripsRepo.findTripDetailsGraph({
                    tripId: trip.id,
                    scheduleId: trip.scheduleId,
                    trainId: trip.trainId,
                    originStationId: hasSegment ? input.origin_station_id : undefined,
                    destinationStationId: hasSegment ? input.destination_station_id : undefined,
                });

                if (hasSegment) {
                    this.validateSegmentStops(stopsList, input.origin_station_id!, input.destination_station_id!);
                }

                return TripSearchMapper.mapTripDetails(
                    trip,
                    stopsList,
                    coachesList,
                    faresList,
                    input.origin_station_id,
                    input.destination_station_id,
                    lang,
                );
            },
        );
    }

    private validateInputs(input: GetTripDetailsInput): void {
        this.validator.validateUuid(input.trip_id, 'tripId');
        if (input.origin_station_id) this.validator.validateUuid(input.origin_station_id, 'originStationId');
        if (input.destination_station_id) this.validator.validateUuid(input.destination_station_id, 'destinationStationId');

        if (Boolean(input.origin_station_id) !== Boolean(input.destination_station_id)) {
            this.validator.throwError('originStationId', FieldErrorCode.FIELD_REQUIRED, 'Both originStationId and destinationStationId must be provided together');
        }
        if (input.origin_station_id && input.origin_station_id === input.destination_station_id) {
            this.validator.throwError('destinationStationId', FieldErrorCode.FIELD_NOT_ALLOWED, 'Origin and destination stations cannot be the same');
        }
    }

    private validateSegmentStops(stopsList: any[], originId: string, destId: string): void {
        const originStop = stopsList.find((s) => s.stationId === originId);
        const destStop = stopsList.find((s) => s.stationId === destId);

        if (!originStop) this.validator.throwError('originStationId', FieldErrorCode.FIELD_NOT_ALLOWED, 'Origin station is not part of this trip route');
        if (!destStop) this.validator.throwError('destinationStationId', FieldErrorCode.FIELD_NOT_ALLOWED, 'Destination station is not part of this trip route');
        if (originStop.stopOrder >= destStop.stopOrder) {
            this.validator.throwError('destinationStationId', FieldErrorCode.FIELD_NOT_ALLOWED, 'Destination station must come after origin station on this route');
        }
    }
}