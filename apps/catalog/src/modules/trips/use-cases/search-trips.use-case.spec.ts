import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { SearchTripsUseCase } from './search-trips.use-case';
import { SearchTripsValidator } from '../validators/search-trips.validator';
import { CairoTimeHelper } from '../helpers/cairo-time.helper';
import { TripSearchMapper } from '../helpers/trip-search.mapper';
import { SearchFilterSortHelper } from '../helpers/search-filter-sort.helper';

describe('SearchTripsUseCase', () => {
    let useCase: SearchTripsUseCase;
    let tripsRepo: any;
    let validator: SearchTripsValidator;
    let seatSeam: any;
    let tripsCache: any;
    let recentSearchesRepo: any;

    const ORIGIN_ID = 'd6b1a41f-a5f5-45c7-b26d-e05a96e548b0';
    const DEST_ID = 'f5bc00ab-cafd-4fb0-98cc-65d4d4c58dff';

    beforeEach(() => {
        jest.spyOn(CairoTimeHelper, 'getNowInfo').mockReturnValue({
            cairoDateStr: '2026-11-21',
            cairoMinutesNow: 600,
        });

        tripsRepo = {
            findActiveStation: jest.fn(),
            findCandidateTrips: jest.fn(),
        };

        validator = new SearchTripsValidator();

        seatSeam = {
            getBulkAvailability: jest.fn().mockResolvedValue(new Map()),
        };

        tripsCache = {
            buildSearchKey: jest.fn().mockReturnValue('catalog:v1:trips:search:mock'),
            buildSearchEpochKey: jest.fn().mockReturnValue('catalog:v1:epoch:search:mock'),
            getOrLoad: jest.fn((_opts, loader) => loader()),
        };

        recentSearchesRepo = {
            recordSearchSafely: jest.fn().mockResolvedValue(undefined),
        };

        useCase = new SearchTripsUseCase(
            tripsRepo,
            validator,
            seatSeam,
            tripsCache,
            recentSearchesRepo,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('should pass station, route, and date invalidation tags to tripsCache.getOrLoad', async () => {
        tripsRepo.findActiveStation
            .mockResolvedValueOnce({ id: ORIGIN_ID, name_ar: 'القاهرة', name_en: 'Cairo' })
            .mockResolvedValueOnce({ id: DEST_ID, name_ar: 'الإسكندرية', name_en: 'Alexandria' });
        tripsRepo.findCandidateTrips.mockResolvedValue([]);

        jest.spyOn(TripSearchMapper, 'buildBaseDayPayload').mockReturnValue({
            date_strip: [{ date: '2026-11-22', has_trips: false }],
            raw_trips: [],
        } as any);
        jest.spyOn(TripSearchMapper, 'mergeAvailability').mockResolvedValue([]);
        jest.spyOn(SearchFilterSortHelper, 'filterSortAndResolve').mockReturnValue({
            trips: [],
            total_count: 0,
        } as any);

        const result = await useCase.execute({
            origin_station_id: ORIGIN_ID,
            destination_station_id: DEST_ID,
            date: '2026-11-22',
            passengers: 2,
            language: 'ar',
        });

        expect(tripsCache.getOrLoad).toHaveBeenCalledWith(
            expect.objectContaining({
                tags: [
                    `tag:route:${ORIGIN_ID}:${DEST_ID}`,
                    'tag:date:2026-11-22',
                    `tag:station:${ORIGIN_ID}`,
                    `tag:station:${DEST_ID}`,
                ],
            }),
            expect.any(Function),
        );
        expect(recentSearchesRepo.recordSearchSafely).not.toHaveBeenCalled();
        expect(result.date_strip).toHaveLength(1);
    });

    it('should record recent search asynchronously when user_id is provided', async () => {
        tripsCache.getOrLoad.mockResolvedValue({
            date_strip: [],
            raw_trips: [],
        });
        jest.spyOn(TripSearchMapper, 'mergeAvailability').mockResolvedValue([]);
        jest.spyOn(SearchFilterSortHelper, 'filterSortAndResolve').mockReturnValue({
            trips: [],
            total_count: 0,
        } as any);

        await useCase.execute({
            origin_station_id: ORIGIN_ID,
            destination_station_id: DEST_ID,
            date: '2026-11-22',
            user_id: 'user-uuid-123',
        });

        expect(recentSearchesRepo.recordSearchSafely).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: 'user-uuid-123',
                originStationId: ORIGIN_ID,
                destinationStationId: DEST_ID,
                departureDate: '2026-11-22',
            }),
        );
    });

    it('should throw NOT_FOUND RpcException if origin station does not exist', async () => {
        tripsRepo.findActiveStation
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({ id: DEST_ID });

        await expect(
            useCase.execute({
                origin_station_id: ORIGIN_ID,
                destination_station_id: DEST_ID,
                date: '2026-11-22',
            }),
        ).rejects.toMatchObject({
            error: { code: GrpcStatus.NOT_FOUND },
        });
    });

    it('should throw INVALID_ARGUMENT when origin and destination stations are identical', async () => {
        await expect(
            useCase.execute({
                origin_station_id: ORIGIN_ID,
                destination_station_id: ORIGIN_ID,
                date: '2026-11-22',
            }),
        ).rejects.toThrow(RpcException);
    });
});