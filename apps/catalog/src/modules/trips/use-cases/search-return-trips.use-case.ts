import { Injectable } from '@nestjs/common';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode, FieldErrorCode } from '@app/common';
import { TripsQueryRepository } from '../repositories/trips-query.repository';
import { SearchTripsValidator } from '../validators/search-trips.validator';
import { SeatAvailabilitySeam } from '../seams/seat-availability.seam';
import { TripsCacheService } from '../trips-cache.service';
import { CairoTimeHelper } from '../helpers/cairo-time.helper';
import { TripSearchMapper } from '../helpers/trip-search.mapper';
import { SearchFilterSortHelper } from '../helpers/search-filter-sort.helper';

export interface SearchReturnTripsInput {
    outbound_trip_id: string;
    outbound_origin_station_id: string;
    outbound_destination_station_id: string;
    return_date: string;
    passengers?: number;
    coach_class?: string;
    train_types?: string[];
    departure_time_from?: string;
    departure_time_to?: string;
    max_price_piasters?: number;
    sort_by?: string;
    language?: string;
    correlation_id?: string;
    user_id?: string;
}

@Injectable()
export class SearchReturnTripsUseCase {
    constructor(
        private readonly tripsRepo: TripsQueryRepository,
        private readonly validator: SearchTripsValidator,
        private readonly seatSeam: SeatAvailabilitySeam,
        private readonly tripsCache: TripsCacheService,
    ) { }

    async execute(input: SearchReturnTripsInput) {
        const lang = this.validator.validateLanguage(input.language);
        const passengers = Math.max(1, input.passengers ?? 1);

        this.validator.validateUuid(input.outbound_trip_id, 'outboundTripId');
        this.validator.validateUuid(input.outbound_origin_station_id, 'outboundOriginStationId');
        this.validator.validateUuid(input.outbound_destination_station_id, 'outboundDestinationStationId');

        const outbound = await this.resolveOutboundTiming(input);
        const { cairoDateStr, cairoMinutesNow } = CairoTimeHelper.getNowInfo();
        const maxDateStr = CairoTimeHelper.addDays(cairoDateStr, this.validator.MAX_ADVANCE_DAYS);

        this.validator.validateRequiredReturnDate(input.return_date, outbound.boardingDate, maxDateStr, lang);

        const validatedFilters = this.validator.validateFilterAndSortParams({
            trainTypes: input.train_types,
            departureTimeFrom: input.departure_time_from,
            departureTimeTo: input.departure_time_to,
            maxPricePiasters: input.max_price_piasters,
            sortBy: input.sort_by,
            language: lang,
        });

        const retOriginId = input.outbound_destination_station_id;
        const retDestId = input.outbound_origin_station_id;

        const baseDayData = await this.getCachedReturnBaseData(
            retOriginId,
            retDestId,
            input.return_date,
            input.coach_class,
            lang,
            cairoDateStr,
            cairoMinutesNow,
            outbound.boardingDate,
            maxDateStr,
        );

        const openTrips = await TripSearchMapper.mergeAvailability(
            baseDayData.raw_trips,
            retOriginId,
            retDestId,
            passengers,
            this.seatSeam,
            cairoDateStr,
            cairoMinutesNow,
        );

        return {
            date_strip: baseDayData.date_strip,
            ...SearchFilterSortHelper.filterReturnAndResolve(
                openTrips,
                validatedFilters,
                outbound.arrivalDate,
                outbound.arrivalMins,
                lang,
            ),
        };
    }

    private async resolveOutboundTiming(input: SearchReturnTripsInput) {
        const outboundTrip = await this.tripsRepo.findTripWithStopsById(input.outbound_trip_id);
        if (!outboundTrip) {
            this.validator.throwRpcError(GrpcStatus.NOT_FOUND, ErrorCode.TRIP_NOT_FOUND, 'Outbound trip not found');
        }

        const stops = outboundTrip.schedule?.stops || [];
        const boardStop = stops.find((s) => s.stationId === input.outbound_origin_station_id);
        const alightStop = stops.find((s) => s.stationId === input.outbound_destination_station_id);

        if (!boardStop || !alightStop?.arrivalTime || boardStop.stopOrder >= alightStop.stopOrder) {
            this.validator.throwError('outboundTripId', FieldErrorCode.FIELD_NOT_ALLOWED, 'Invalid outbound trip segment');
        }

        const serviceDate = CairoTimeHelper.formatServiceDate(outboundTrip.serviceDate);
        return {
            boardingDate: CairoTimeHelper.addDays(serviceDate, boardStop.dayOffset),
            arrivalDate: CairoTimeHelper.addDays(serviceDate, alightStop.dayOffset),
            arrivalMins: CairoTimeHelper.timeToMinutes(alightStop.arrivalTime) + outboundTrip.delayMinutes,
        };
    }

    private async getCachedReturnBaseData(
        retOriginId: string,
        retDestId: string,
        returnDate: string,
        coachClass: string | undefined,
        lang: 'ar' | 'en',
        cairoDateStr: string,
        cairoMinutesNow: number,
        minSelectableDate: string,
        maxDateStr: string,
    ) {
        return this.tripsCache.getOrLoad<{ date_strip: any[]; raw_trips: any[] }>(
            {
                key: this.tripsCache.buildSearchKey({
                    originStationId: retOriginId,
                    destinationStationId: retDestId,
                    date: returnDate,
                    passengers: 1,
                    coachClass,
                    sortBy: 'base',
                    language: lang,
                }),
                epochKey: this.tripsCache.buildSearchEpochKey(retOriginId, retDestId, returnDate),
                tags: [`tag:route:${retOriginId}:${retDestId}`, `tag:date:${returnDate}`],
            },
            async () => {
                const [retOrigin, retDest] = await Promise.all([
                    this.tripsRepo.findActiveStation(retOriginId),
                    this.tripsRepo.findActiveStation(retDestId),
                ]);
                if (!retOrigin || !retDest) {
                    this.validator.throwRpcError(GrpcStatus.NOT_FOUND, ErrorCode.STATION_NOT_FOUND, 'Station not found');
                }

                const stripDates = [-2, -1, 0, 1, 2].map((o) => CairoTimeHelper.addDays(returnDate, o));
                const candidates = await this.tripsRepo.findCandidateTrips({
                    originStationId: retOriginId,
                    destinationStationId: retDestId,
                    startDate: CairoTimeHelper.addDays(stripDates[0], -1),
                    endDate: stripDates[stripDates.length - 1],
                });

                return TripSearchMapper.buildBaseDayPayload(
                    candidates,
                    retOrigin,
                    retDest,
                    returnDate,
                    coachClass,
                    lang,
                    cairoDateStr,
                    cairoMinutesNow,
                    maxDateStr,
                    stripDates,
                    minSelectableDate,
                );
            },
        );
    }
}