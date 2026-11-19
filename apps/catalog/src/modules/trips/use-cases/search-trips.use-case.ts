import { Injectable } from '@nestjs/common';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode } from '@app/common';
import { TripsCacheService } from '../trips-cache.service';
import { CairoTimeHelper } from '../helpers/cairo-time.helper';
import { SearchTripsValidator } from '../validators/search-trips.validator';
import { TripsQueryRepository } from '../repositories/trips-query.repository';
import { SeatAvailabilitySeam } from '../seams/seat-availability.seam';
import { SearchFilterSortHelper } from '../helpers/search-filter-sort.helper';
import { TripSearchMapper } from '../helpers/trip-search.mapper';
import { RecentSearchesRepository } from '../repositories/recent-searches.repository';

export interface SearchTripsInput {
    origin_station_id: string;
    destination_station_id: string;
    date: string;
    passengers?: number;
    coach_class?: string;
    train_type?: string;
    train_types?: string[];
    train_number?: string;
    departure_time_from?: string;
    departure_time_to?: string;
    max_price_piasters?: number;
    return_date?: string;
    sort_by?: string;
    language?: string;
    correlation_id?: string;
    user_id?: string;
}

@Injectable()
export class SearchTripsUseCase {
    constructor(
        private readonly tripsRepo: TripsQueryRepository,
        private readonly validator: SearchTripsValidator,
        private readonly seatSeam: SeatAvailabilitySeam,
        private readonly tripsCache: TripsCacheService,
        private readonly recentSearchesRepo: RecentSearchesRepository,
    ) { }

    async execute(input: SearchTripsInput) {
        const lang = this.validator.validateLanguage(input.language);
        const passengers = Math.max(1, input.passengers ?? 1);
        const { cairoDateStr, cairoMinutesNow } = CairoTimeHelper.getNowInfo();
        const maxDateStr = CairoTimeHelper.addDays(cairoDateStr, this.validator.MAX_ADVANCE_DAYS);

        this.validator.validateSearchInput(input, passengers, input.sort_by || 'departure_asc');
        this.validator.validateReturnDateIfPresent(input.return_date, input.date, maxDateStr, lang);

        const validatedFilters = this.validator.validateFilterAndSortParams({
            trainTypes: [...(input.train_types || []), ...(input.train_type ? [input.train_type] : [])],
            departureTimeFrom: input.departure_time_from,
            departureTimeTo: input.departure_time_to,
            maxPricePiasters: input.max_price_piasters,
            sortBy: input.sort_by,
            language: lang,
        });
        const normalizedTrainNum = SearchFilterSortHelper.normalizeTrainNumber(input.train_number);

        const baseDayData = await this.getCachedBaseDayData(
            input,
            lang,
            cairoDateStr,
            cairoMinutesNow,
            maxDateStr,
        );

        if (input.user_id) {
            void this.recentSearchesRepo.recordSearchSafely({
                userId: input.user_id,
                originStationId: input.origin_station_id,
                destinationStationId: input.destination_station_id,
                departureDate: input.date,
                returnDate: input.return_date || null,
                isRoundTrip: Boolean(input.return_date?.trim()),
                coachClass: (input.coach_class || 'FIRST_AC').toUpperCase(),
                passengers,
                trainNumber: normalizedTrainNum,
            });
        }

        const openTrips = await TripSearchMapper.mergeAvailability(
            baseDayData.raw_trips,
            input.origin_station_id,
            input.destination_station_id,
            passengers,
            this.seatSeam,
            cairoDateStr,
            cairoMinutesNow,
        );

        return {
            date_strip: baseDayData.date_strip,
            ...SearchFilterSortHelper.filterSortAndResolve(
                openTrips,
                validatedFilters,
                normalizedTrainNum,
                lang,
            ),
        };
    }

    private async getCachedBaseDayData(
        input: SearchTripsInput,
        lang: 'ar' | 'en',
        cairoDateStr: string,
        cairoMinutesNow: number,
        maxDateStr: string,
    ) {
        return this.tripsCache.getOrLoad<{ date_strip: any[]; raw_trips: any[] }>(
            {
                key: this.tripsCache.buildSearchKey({
                    originStationId: input.origin_station_id,
                    destinationStationId: input.destination_station_id,
                    date: input.date,
                    passengers: 1,
                    coachClass: input.coach_class,
                    sortBy: 'base',
                    language: lang,
                }),
                epochKey: this.tripsCache.buildSearchEpochKey(
                    input.origin_station_id,
                    input.destination_station_id,
                    input.date,
                ),
                tags: [
                    `tag:route:${input.origin_station_id}:${input.destination_station_id}`,
                    `tag:date:${input.date}`,
                ],
            },
            async () => {
                const [originStation, destStation] = await Promise.all([
                    this.tripsRepo.findActiveStation(input.origin_station_id),
                    this.tripsRepo.findActiveStation(input.destination_station_id),
                ]);
                if (!originStation) {
                    this.validator.throwRpcError(GrpcStatus.NOT_FOUND, ErrorCode.STATION_NOT_FOUND, 'Origin station not found.');
                }
                if (!destStation) {
                    this.validator.throwRpcError(GrpcStatus.NOT_FOUND, ErrorCode.STATION_NOT_FOUND, 'Destination station not found.');
                }

                const stripDates = [-2, -1, 0, 1, 2].map((o) => CairoTimeHelper.addDays(input.date, o));
                const candidates = await this.tripsRepo.findCandidateTrips({
                    originStationId: input.origin_station_id,
                    destinationStationId: input.destination_station_id,
                    startDate: CairoTimeHelper.addDays(stripDates[0], -1),
                    endDate: stripDates[stripDates.length - 1],
                });

                return TripSearchMapper.buildBaseDayPayload(
                    candidates,
                    originStation,
                    destStation,
                    input.date,
                    input.coach_class,
                    lang,
                    cairoDateStr,
                    cairoMinutesNow,
                    maxDateStr,
                    stripDates,
                );
            },
        );
    }
}