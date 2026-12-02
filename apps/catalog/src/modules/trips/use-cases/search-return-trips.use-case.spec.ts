import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { SearchTripsValidator } from '../validators/search-trips.validator';
import { CairoTimeHelper } from '../helpers/cairo-time.helper';
import { TripSearchMapper } from '../helpers/trip-search.mapper';
import { SearchFilterSortHelper } from '../helpers/search-filter-sort.helper';
import { SearchReturnTripsUseCase } from './search-return-trips.use-case';

describe('SearchReturnTripsUseCase', () => {
    let useCase: SearchReturnTripsUseCase;
    let tripsRepo: any;
    let validator: SearchTripsValidator;
    let seatSeam: any;
    let tripsCache: any;

    const OUTBOUND_TRIP_ID = '11111111-1111-4111-8111-111111111111';
    const OUT_ORIGIN_ID = 'd6b1a41f-a5f5-45c7-b26d-e05a96e548b0';
    const OUT_DEST_ID = 'f5bc00ab-cafd-4fb0-98cc-65d4d4c58dff';

    beforeEach(() => {
        jest.spyOn(CairoTimeHelper, 'getNowInfo').mockReturnValue({
            cairoDateStr: '2026-11-21',
            cairoMinutesNow: 600,
        });

        tripsRepo = {
            findTripWithStopsById: jest.fn(),
            findActiveStation: jest.fn(),
            findCandidateTrips: jest.fn(),
        };

        validator = new SearchTripsValidator();

        seatSeam = {
            getBulkAvailability: jest.fn().mockResolvedValue(new Map()),
        };

        tripsCache = {
            buildSearchKey: jest.fn().mockReturnValue('catalog:v1:trips:return:mock'),
            buildSearchEpochKey: jest.fn().mockReturnValue('catalog:v1:epoch:return:mock'),
            getOrLoad: jest.fn((_opts, loader) => loader()),
        };

        useCase = new SearchReturnTripsUseCase(
            tripsRepo,
            validator,
            seatSeam,
            tripsCache,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('should swap origin/destination and register station invalidation tags', async () => {
        tripsRepo.findTripWithStopsById.mockResolvedValue({
            id: OUTBOUND_TRIP_ID,
            serviceDate: '2026-11-22',
            delayMinutes: 0,
            schedule: {
                stops: [
                    { stationId: OUT_ORIGIN_ID, stopOrder: 1, dayOffset: 0, departureTime: '08:00:00' },
                    { stationId: OUT_DEST_ID, stopOrder: 2, dayOffset: 0, arrivalTime: '11:00:00' },
                ],
            },
        });

        tripsRepo.findActiveStation
            .mockResolvedValueOnce({ id: OUT_DEST_ID })
            .mockResolvedValueOnce({ id: OUT_ORIGIN_ID });
        tripsRepo.findCandidateTrips.mockResolvedValue([]);

        jest.spyOn(TripSearchMapper, 'buildBaseDayPayload').mockReturnValue({
            date_strip: [],
            raw_trips: [],
        } as any);
        jest.spyOn(TripSearchMapper, 'mergeAvailability').mockResolvedValue([]);
        jest.spyOn(SearchFilterSortHelper, 'filterReturnAndResolve').mockReturnValue({
            trips: [],
            total_count: 0,
        } as any);

        await useCase.execute({
            outbound_trip_id: OUTBOUND_TRIP_ID,
            outbound_origin_station_id: OUT_ORIGIN_ID,
            outbound_destination_station_id: OUT_DEST_ID,
            return_date: '2026-11-24',
            passengers: 1,
        });

        expect(tripsCache.getOrLoad).toHaveBeenCalledWith(
            expect.objectContaining({
                tags: [
                    `tag:route:${OUT_DEST_ID}:${OUT_ORIGIN_ID}`,
                    'tag:date:2026-11-24',
                    `tag:station:${OUT_DEST_ID}`,
                    `tag:station:${OUT_ORIGIN_ID}`,
                ],
            }),
            expect.any(Function),
        );
    });

    it('should throw NOT_FOUND if outbound trip does not exist', async () => {
        tripsRepo.findTripWithStopsById.mockResolvedValue(null);

        await expect(
            useCase.execute({
                outbound_trip_id: OUTBOUND_TRIP_ID,
                outbound_origin_station_id: OUT_ORIGIN_ID,
                outbound_destination_station_id: OUT_DEST_ID,
                return_date: '2026-11-24',
            }),
        ).rejects.toMatchObject({
            error: { code: GrpcStatus.NOT_FOUND },
        });
    });

    it('should throw INVALID_ARGUMENT when outbound stop order is reversed', async () => {
        tripsRepo.findTripWithStopsById.mockResolvedValue({
            id: OUTBOUND_TRIP_ID,
            serviceDate: '2026-11-22',
            delayMinutes: 0,
            schedule: {
                stops: [
                    { stationId: OUT_ORIGIN_ID, stopOrder: 3, dayOffset: 0 },
                    { stationId: OUT_DEST_ID, stopOrder: 1, dayOffset: 0, arrivalTime: '11:00:00' },
                ],
            },
        });

        await expect(
            useCase.execute({
                outbound_trip_id: OUTBOUND_TRIP_ID,
                outbound_origin_station_id: OUT_ORIGIN_ID,
                outbound_destination_station_id: OUT_DEST_ID,
                return_date: '2026-11-24',
            }),
        ).rejects.toThrow(RpcException);
    });
});