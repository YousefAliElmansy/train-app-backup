import { Test, TestingModule } from '@nestjs/testing';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode, FieldErrorCode } from '@app/common';
import { GetTripDetailsUseCase } from './get-trip-details.use-case';
import { TripsQueryRepository } from '../repositories/trips-query.repository';
import { TripsCacheService } from '../trips-cache.service';
import { SearchTripsValidator } from '../validators/search-trips.validator';
import { TripSearchMapper } from '../helpers/trip-search.mapper';

describe('GetTripDetailsUseCase', () => {
    let useCase: GetTripDetailsUseCase;
    let tripsRepo: jest.Mocked<TripsQueryRepository>;
    let tripsCache: jest.Mocked<TripsCacheService>;
    let validator: SearchTripsValidator;

    const TRIP_ID = '11111111-1111-4111-8111-111111111111';
    const ORIGIN_ID = '22222222-2222-4222-8222-222222222222';
    const DEST_ID = '33333333-3333-4333-8333-333333333333';
    const OTHER_STATION_ID = '44444444-4444-4444-8444-444444444444';

    const mockTrip = {
        id: TRIP_ID,
        scheduleId: 'sched-1',
        trainId: 'train-1',
        serviceDate: '2026-11-20',
        status: 'SCHEDULED',
        delayMinutes: 0,
        train: { trainNumber: '980', trainType: 'VIP', nameEn: 'VIP', nameAr: 'VIP مكيف' },
    };

    const mockStops = [
        { stationId: ORIGIN_ID, stopOrder: 1, arrivalTime: null, departureTime: '08:00:00', dayOffset: 0, station: { code: 'CAI', name_en: 'Cairo', name_ar: 'القاهرة', city_en: 'Cairo', city_ar: 'القاهرة' } },
        { stationId: DEST_ID, stopOrder: 5, arrivalTime: '20:00:00', departureTime: null, dayOffset: 0, station: { code: 'ASW', name_en: 'Aswan', name_ar: 'أسوان', city_en: 'Aswan', city_ar: 'أسوان' } },
    ];

    const mockCoaches = [{ id: 'coach-1', coachNumber: 1, coachClassId: 'cls-1', seatCount: 40, coachClass: { code: 'FIRST_AC', nameEn: 'First AC', nameAr: 'أولى مكيفة' }, seats: [] }];
    const mockFares = [{ coachClassId: 'cls-1', pricePiasters: 35000 }];

    beforeEach(async () => {
        const mockRepo = {
            findTripWithTrainById: jest.fn(),
            findTripDetailsGraph: jest.fn(),
        };

        const mockCache = {
            buildTripDetailsKey: jest.fn().mockReturnValue('trip:details:key'),
            buildTripEpochKey: jest.fn().mockReturnValue('trip:epoch:key'),
            getOrLoad: jest.fn().mockImplementation((_opts, loader) => loader()),
        };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                GetTripDetailsUseCase,
                SearchTripsValidator,
                { provide: TripsQueryRepository, useValue: mockRepo },
                { provide: TripsCacheService, useValue: mockCache },
            ],
        }).compile();

        useCase = module.get(GetTripDetailsUseCase);
        tripsRepo = module.get(TripsQueryRepository);
        tripsCache = module.get(TripsCacheService);
        validator = module.get(SearchTripsValidator);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('should return mapped trip details with segment stops and fares', async () => {
        const expectedMapped = { trip_id: TRIP_ID, stops: [], coaches: [] };
        tripsRepo.findTripWithTrainById.mockResolvedValue(mockTrip as any);
        tripsRepo.findTripDetailsGraph.mockResolvedValue([mockStops, mockCoaches, mockFares] as any);
        const mapSpy = jest.spyOn(TripSearchMapper, 'mapTripDetails').mockReturnValue(expectedMapped as any);

        const result = await useCase.execute({
            trip_id: TRIP_ID,
            origin_station_id: ORIGIN_ID,
            destination_station_id: DEST_ID,
            language: 'en',
        });

        expect(tripsCache.buildTripDetailsKey).toHaveBeenCalledWith({
            tripId: TRIP_ID,
            originStationId: ORIGIN_ID,
            destinationStationId: DEST_ID,
            language: 'en',
        });
        expect(tripsRepo.findTripDetailsGraph).toHaveBeenCalledWith({
            tripId: TRIP_ID,
            scheduleId: 'sched-1',
            trainId: 'train-1',
            originStationId: ORIGIN_ID,
            destinationStationId: DEST_ID,
        });
        expect(mapSpy).toHaveBeenCalledWith(mockTrip, mockStops, mockCoaches, mockFares, ORIGIN_ID, DEST_ID, 'en');
        expect(result).toEqual(expectedMapped);
    });

    it('should return trip details without segment when origin and destination are omitted', async () => {
        tripsRepo.findTripWithTrainById.mockResolvedValue(mockTrip as any);
        tripsRepo.findTripDetailsGraph.mockResolvedValue([mockStops, mockCoaches, []] as any);
        jest.spyOn(TripSearchMapper, 'mapTripDetails').mockReturnValue({ trip_id: TRIP_ID } as any);

        const result = await useCase.execute({ trip_id: TRIP_ID });

        expect(tripsRepo.findTripDetailsGraph).toHaveBeenCalledWith({
            tripId: TRIP_ID,
            scheduleId: 'sched-1',
            trainId: 'train-1',
            originStationId: undefined,
            destinationStationId: undefined,
        });
        expect(result).toEqual({ trip_id: TRIP_ID });
    });

    it('should throw NOT_FOUND RpcException when scheduled trip does not exist', async () => {
        tripsRepo.findTripWithTrainById.mockResolvedValue(null);

        try {
            await useCase.execute({ trip_id: TRIP_ID });
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const errorObj = err.getError();
            expect(errorObj.code).toBe(GrpcStatus.NOT_FOUND);
            expect(JSON.parse(errorObj.message).errorCode).toBe(ErrorCode.TRIP_NOT_FOUND);
        }
    });

    it('should throw VALIDATION_FAILED when trip_id is not a valid UUID', async () => {
        await expect(useCase.execute({ trip_id: 'invalid-uuid' })).rejects.toThrow(RpcException);
        expect(tripsCache.getOrLoad).not.toHaveBeenCalled();
    });

    it('should throw FIELD_REQUIRED when only one of origin or destination station is provided', async () => {
        try {
            await useCase.execute({ trip_id: TRIP_ID, origin_station_id: ORIGIN_ID });
            fail('Expected RpcException');
        } catch (err: any) {
            const parsed = JSON.parse(err.getError().message);
            expect(parsed.details[0].code).toBe(FieldErrorCode.FIELD_REQUIRED);
        }
    });

    it('should throw FIELD_NOT_ALLOWED when origin and destination stations are identical', async () => {
        try {
            await useCase.execute({
                trip_id: TRIP_ID,
                origin_station_id: ORIGIN_ID,
                destination_station_id: ORIGIN_ID,
            });
            fail('Expected RpcException');
        } catch (err: any) {
            const parsed = JSON.parse(err.getError().message);
            expect(parsed.details[0].code).toBe(FieldErrorCode.FIELD_NOT_ALLOWED);
        }
    });

    it('should throw FIELD_NOT_ALLOWED when origin station is not on the trip route', async () => {
        tripsRepo.findTripWithTrainById.mockResolvedValue(mockTrip as any);
        tripsRepo.findTripDetailsGraph.mockResolvedValue([mockStops, mockCoaches, []] as any);

        await expect(
            useCase.execute({
                trip_id: TRIP_ID,
                origin_station_id: OTHER_STATION_ID,
                destination_station_id: DEST_ID,
            }),
        ).rejects.toThrow(RpcException);
    });

    it('should throw FIELD_NOT_ALLOWED when destination station is not on the trip route', async () => {
        tripsRepo.findTripWithTrainById.mockResolvedValue(mockTrip as any);
        tripsRepo.findTripDetailsGraph.mockResolvedValue([mockStops, mockCoaches, []] as any);

        await expect(
            useCase.execute({
                trip_id: TRIP_ID,
                origin_station_id: ORIGIN_ID,
                destination_station_id: OTHER_STATION_ID,
            }),
        ).rejects.toThrow(RpcException);
    });

    it('should throw FIELD_NOT_ALLOWED when destination comes before origin on the route', async () => {
        tripsRepo.findTripWithTrainById.mockResolvedValue(mockTrip as any);
        tripsRepo.findTripDetailsGraph.mockResolvedValue([mockStops, mockCoaches, []] as any);

        await expect(
            useCase.execute({
                trip_id: TRIP_ID,
                origin_station_id: DEST_ID,
                destination_station_id: ORIGIN_ID,
            }),
        ).rejects.toThrow(RpcException);
    });
});