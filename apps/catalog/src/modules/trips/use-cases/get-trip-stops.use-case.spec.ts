import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { GetTripStopsUseCase } from './get-trip-stops.use-case';
import { SearchTripsValidator } from '../validators/search-trips.validator';

describe('GetTripStopsUseCase', () => {
    let useCase: GetTripStopsUseCase;
    let dataSource: any;
    let tripRepo: any;
    let stopQueryBuilder: any;
    let tripsCache: any;
    let validator: SearchTripsValidator;

    const TRIP_ID = '33333333-3333-4333-8333-333333333333';
    const ORIGIN_ID = 'd6b1a41f-a5f5-45c7-b26d-e05a96e548b0';
    const MID_ID = '73c7afc9-6c78-4fb2-ae11-22aa9598051d';
    const DEST_ID = 'f5bc00ab-cafd-4fb0-98cc-65d4d4c58dff';

    beforeEach(() => {
        tripRepo = {
            findOne: jest.fn(),
        };

        stopQueryBuilder = {
            innerJoinAndSelect: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            getMany: jest.fn(),
        };

        dataSource = {
            getRepository: jest.fn((entity) => {
                if (entity.name === 'ScheduledTrip') return tripRepo;
                return { createQueryBuilder: () => stopQueryBuilder };
            }),
        };

        tripsCache = {
            buildTripEpochKey: jest.fn().mockReturnValue('catalog:v1:epoch:trip:mock'),
            getOrLoad: jest.fn((_opts, loader) => loader()),
        };

        validator = new SearchTripsValidator();

        useCase = new GetTripStopsUseCase(dataSource, tripsCache, validator);
    });

    it('should return filtered segment stops and pass trip + station invalidation tags', async () => {
        tripRepo.findOne.mockResolvedValue({
            id: TRIP_ID,
            scheduleId: 'sched-1',
            serviceDate: '2026-11-22',
            train: { trainNumber: '901', trainType: 'VIP' },
        });

        stopQueryBuilder.getMany.mockResolvedValue([
            {
                stationId: ORIGIN_ID,
                stopOrder: 1,
                arrivalTime: null,
                departureTime: '08:00:00',
                dayOffset: 0,
                station: { code: 'CAI', name_ar: 'القاهرة', name_en: 'Cairo', city_ar: 'القاهرة', city_en: 'Cairo' },
            },
            {
                stationId: MID_ID,
                stopOrder: 2,
                arrivalTime: '09:30:00',
                departureTime: '09:35:00',
                dayOffset: 0,
                station: { code: 'TNT', name_ar: 'طنطا', name_en: 'Tanta', city_ar: 'الغربية', city_en: 'Gharbia' },
            },
            {
                stationId: DEST_ID,
                stopOrder: 3,
                arrivalTime: '11:00:00',
                departureTime: null,
                dayOffset: 0,
                station: { code: 'ALX', name_ar: 'الإسكندرية', name_en: 'Alexandria', city_ar: 'الإسكندرية', city_en: 'Alexandria' },
            },
        ]);

        const result = await useCase.execute({
            trip_id: TRIP_ID,
            origin_station_id: ORIGIN_ID,
            destination_station_id: DEST_ID,
            language: 'ar',
        });

        expect(tripsCache.getOrLoad).toHaveBeenCalledWith(
            expect.objectContaining({
                tags: [
                    `tag:trip:${TRIP_ID}`,
                    `tag:station:${ORIGIN_ID}`,
                    `tag:station:${DEST_ID}`,
                ],
                ttlSeconds: 1800,
            }),
            expect.any(Function),
        );

        expect(result.intermediate_stops_count).toBe(1);
        expect(result.stops).toHaveLength(3);
        expect(result.stops[0]).toMatchObject({
            station_code: 'CAI',
            arrival_time: '',
            departure_time: '08:00',
            is_boarding_stop: true,
            is_alighting_stop: false,
        });
        expect(result.stops[2]).toMatchObject({
            station_code: 'ALX',
            arrival_time: '11:00',
            departure_time: '',
            is_boarding_stop: false,
            is_alighting_stop: true,
        });
    });

    it('should throw NOT_FOUND if scheduled trip does not exist', async () => {
        tripRepo.findOne.mockResolvedValue(null);

        await expect(
            useCase.execute({
                trip_id: TRIP_ID,
                origin_station_id: ORIGIN_ID,
                destination_station_id: DEST_ID,
            }),
        ).rejects.toMatchObject({
            error: { code: GrpcStatus.NOT_FOUND },
        });
    });

    it('should throw INVALID_ARGUMENT when destination stop precedes origin stop', async () => {
        tripRepo.findOne.mockResolvedValue({
            id: TRIP_ID,
            scheduleId: 'sched-1',
            serviceDate: '2026-11-22',
            train: { trainNumber: '901', trainType: 'VIP' },
        });

        stopQueryBuilder.getMany.mockResolvedValue([
            { stationId: ORIGIN_ID, stopOrder: 3, station: {} },
            { stationId: DEST_ID, stopOrder: 1, station: {} },
        ]);

        await expect(
            useCase.execute({
                trip_id: TRIP_ID,
                origin_station_id: ORIGIN_ID,
                destination_station_id: DEST_ID,
            }),
        ).rejects.toThrow(RpcException);
    });
});