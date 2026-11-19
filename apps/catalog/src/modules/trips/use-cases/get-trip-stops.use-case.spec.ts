import { Test, TestingModule } from '@nestjs/testing';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource } from 'typeorm';
import { ErrorCode, FieldErrorCode } from '@app/common';
import { GetTripStopsUseCase } from './get-trip-stops.use-case';
import { TripsCacheService } from '../trips-cache.service';
import { SearchTripsValidator } from '../validators/search-trips.validator';

describe('GetTripStopsUseCase', () => {
    let useCase: GetTripStopsUseCase;
    let dataSource: { getRepository: jest.Mock };
    let tripsCache: jest.Mocked<TripsCacheService>;
    let tripRepo: { findOne: jest.Mock };
    let stopQb: any;

    const TRIP_ID = '11111111-1111-4111-8111-111111111111';
    const CAI_ID = '22222222-2222-4222-8222-222222222222';
    const AST_ID = '33333333-3333-4333-8333-333333333333';
    const LXR_ID = '44444444-4444-4444-8444-444444444444';
    const ASW_ID = '55555555-5555-4555-8555-555555555555';
    const UNKNOWN_STATION_ID = '66666666-6666-4666-8666-666666666666';

    const mockTrip = {
        id: TRIP_ID,
        scheduleId: 'sched-1',
        serviceDate: '2026-11-20',
        train: { trainNumber: '980', trainType: 'VIP' },
    };

    const mockAllStops = [
        {
            stationId: CAI_ID,
            stopOrder: 1,
            arrivalTime: null,
            departureTime: '20:00:00',
            dayOffset: 0,
            station: { code: 'CAI', name_en: 'Cairo', name_ar: 'القاهرة', city_en: 'Cairo', city_ar: 'القاهرة' },
        },
        {
            stationId: AST_ID,
            stopOrder: 2,
            arrivalTime: '01:15:00',
            departureTime: '01:25:00',
            dayOffset: 1,
            station: { code: 'AST', name_en: 'Assiut', name_ar: 'أسيوط', city_en: 'Assiut', city_ar: 'أسيوط' },
        },
        {
            stationId: LXR_ID,
            stopOrder: 3,
            arrivalTime: '05:30:00',
            departureTime: '05:45:00',
            dayOffset: 1,
            station: { code: 'LXR', name_en: 'Luxor', name_ar: 'الأقصر', city_en: 'Luxor', city_ar: 'الأقصر' },
        },
        {
            stationId: ASW_ID,
            stopOrder: 4,
            arrivalTime: '08:50:00',
            departureTime: null,
            dayOffset: 1,
            station: { code: 'ASW', name_en: 'Aswan', name_ar: 'أسوان', city_en: 'Aswan', city_ar: 'أسوان' },
        },
    ];

    beforeEach(async () => {
        tripRepo = { findOne: jest.fn() };
        stopQb = {
            innerJoinAndSelect: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            getMany: jest.fn(),
        };

        dataSource = {
            getRepository: jest.fn().mockImplementation((entity) => {
                if (entity?.name === 'ScheduledTrip') return tripRepo;
                return { createQueryBuilder: jest.fn().mockReturnValue(stopQb) };
            }),
        };

        const mockCache = {
            buildTripEpochKey: jest.fn().mockReturnValue(`epoch:trip:${TRIP_ID}`),
            getOrLoad: jest.fn().mockImplementation((_opts, loader) => loader()),
        };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                GetTripStopsUseCase,
                SearchTripsValidator,
                { provide: DataSource, useValue: dataSource },
                { provide: TripsCacheService, useValue: mockCache },
            ],
        }).compile();

        useCase = module.get(GetTripStopsUseCase);
        tripsCache = module.get(TripsCacheService);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    it('should return filtered segment stops in English with calculated dates and boarding/alighting flags', async () => {
        tripRepo.findOne.mockResolvedValue(mockTrip);
        stopQb.getMany.mockResolvedValue(mockAllStops);

        const result = await useCase.execute({
            trip_id: TRIP_ID,
            origin_station_id: AST_ID,
            destination_station_id: ASW_ID,
            language: 'en',
        });

        expect(tripsCache.getOrLoad).toHaveBeenCalledWith(
            expect.objectContaining({
                key: `catalog:v1:trip-stops:${TRIP_ID}:${AST_ID}:${ASW_ID}:en`,
                tags: [`tag:trip:${TRIP_ID}`],
                ttlSeconds: 1800,
            }),
            expect.any(Function),
        );

        expect(result).toEqual({
            trip_id: TRIP_ID,
            train_number: '980',
            train_type: 'VIP',
            intermediate_stops_count: 1, // Luxor only between Assiut and Aswan
            stops: [
                {
                    station_id: AST_ID,
                    station_code: 'AST',
                    station_name: 'Assiut',
                    city: 'Assiut',
                    stop_order: 2,
                    arrival_time: '', // hidden for boarding stop
                    departure_time: '01:25',
                    stop_date: '2026-11-21',
                    day_offset: 0, // relative to Assiut (day 1 - day 1)
                    is_boarding_stop: true,
                    is_alighting_stop: false,
                },
                {
                    station_id: LXR_ID,
                    station_code: 'LXR',
                    station_name: 'Luxor',
                    city: 'Luxor',
                    stop_order: 3,
                    arrival_time: '05:30',
                    departure_time: '05:45',
                    stop_date: '2026-11-21',
                    day_offset: 0,
                    is_boarding_stop: false,
                    is_alighting_stop: false,
                },
                {
                    station_id: ASW_ID,
                    station_code: 'ASW',
                    station_name: 'Aswan',
                    city: 'Aswan',
                    stop_order: 4,
                    arrival_time: '08:50',
                    departure_time: '', // hidden for alighting stop
                    stop_date: '2026-11-21',
                    day_offset: 0,
                    is_boarding_stop: false,
                    is_alighting_stop: true,
                },
            ],
        });
    });

    it('should default language to Arabic and compute relative day_offset across midnight', async () => {
        tripRepo.findOne.mockResolvedValue(mockTrip);
        stopQb.getMany.mockResolvedValue(mockAllStops);

        const result = await useCase.execute({
            trip_id: TRIP_ID,
            origin_station_id: CAI_ID,
            destination_station_id: AST_ID,
        });

        expect(result.intermediate_stops_count).toBe(0);
        expect(result.stops[0].station_name).toBe('القاهرة');
        expect(result.stops[0].stop_date).toBe('2026-11-20');
        expect(result.stops[0].day_offset).toBe(0);

        expect(result.stops[1].station_name).toBe('أسيوط');
        expect(result.stops[1].stop_date).toBe('2026-11-21');
        expect(result.stops[1].day_offset).toBe(1);
    });

    it('should throw VALIDATION_FAILED when any UUID input is invalid', async () => {
        await expect(
            useCase.execute({
                trip_id: 'not-a-uuid',
                origin_station_id: CAI_ID,
                destination_station_id: ASW_ID,
            }),
        ).rejects.toThrow(RpcException);

        expect(tripsCache.getOrLoad).not.toHaveBeenCalled();
    });

    it('should throw NOT_FOUND RpcException when scheduled trip does not exist', async () => {
        tripRepo.findOne.mockResolvedValue(null);

        try {
            await useCase.execute({
                trip_id: TRIP_ID,
                origin_station_id: CAI_ID,
                destination_station_id: ASW_ID,
            });
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const errorObj = err.getError();
            expect(errorObj.code).toBe(GrpcStatus.NOT_FOUND);
            expect(JSON.parse(errorObj.message).errorCode).toBe(ErrorCode.TRIP_NOT_FOUND);
        }
    });

    it('should throw FIELD_NOT_ALLOWED when station is missing from route or destination precedes origin', async () => {
        tripRepo.findOne.mockResolvedValue(mockTrip);
        stopQb.getMany.mockResolvedValue(mockAllStops);

        // Station not on route
        await expect(
            useCase.execute({
                trip_id: TRIP_ID,
                origin_station_id: UNKNOWN_STATION_ID,
                destination_station_id: ASW_ID,
            }),
        ).rejects.toThrow(RpcException);

        // Reversed direction (Aswan -> Cairo)
        try {
            await useCase.execute({
                trip_id: TRIP_ID,
                origin_station_id: ASW_ID,
                destination_station_id: CAI_ID,
            });
            fail('Expected RpcException');
        } catch (err: any) {
            const parsed = JSON.parse(err.getError().message);
            expect(parsed.details[0].code).toBe(FieldErrorCode.FIELD_NOT_ALLOWED);
        }
    });
});