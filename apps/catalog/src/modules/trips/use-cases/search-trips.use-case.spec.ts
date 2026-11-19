import { Test, TestingModule } from '@nestjs/testing';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode, FieldErrorCode } from '@app/common';
import { SearchTripsUseCase } from './search-trips.use-case';
import { TripsQueryRepository } from '../repositories/trips-query.repository';
import { SearchTripsValidator } from '../validators/search-trips.validator';
import { SeatAvailabilitySeam } from '../seams/seat-availability.seam';
import { TripsCacheService } from '../trips-cache.service';
import { RecentSearchesRepository } from '../repositories/recent-searches.repository';
import { CairoTimeHelper } from '../helpers/cairo-time.helper';
import { TripSearchMapper } from '../helpers/trip-search.mapper';
import { SearchFilterSortHelper } from '../helpers/search-filter-sort.helper';

describe('SearchTripsUseCase', () => {
    let useCase: SearchTripsUseCase;
    let tripsRepo: jest.Mocked<TripsQueryRepository>;
    let tripsCache: jest.Mocked<TripsCacheService>;
    let seatSeam: jest.Mocked<SeatAvailabilitySeam>;
    let recentSearchesRepo: jest.Mocked<RecentSearchesRepository>;

    const CAI_ID = '11111111-1111-4111-8111-111111111111';
    const ASW_ID = '22222222-2222-4222-8222-222222222222';
    const USER_ID = '33333333-3333-4333-8333-333333333333';

    const mockOriginStation = { id: CAI_ID, code: 'CAI', name_en: 'Cairo', name_ar: 'القاهرة' };
    const mockDestStation = { id: ASW_ID, code: 'ASW', name_en: 'Aswan', name_ar: 'أسوان' };

    beforeEach(async () => {
        jest.spyOn(CairoTimeHelper, 'getNowInfo').mockReturnValue({
            cairoDateStr: '2026-11-19',
            cairoMinutesNow: 600,
        } as any);

        const mockRepo = {
            findActiveStation: jest.fn(),
            findCandidateTrips: jest.fn(),
        };

        const mockCache = {
            buildSearchKey: jest.fn().mockReturnValue('search:outbound:key'),
            buildSearchEpochKey: jest.fn().mockReturnValue('search:outbound:epoch'),
            getOrLoad: jest.fn().mockImplementation((_opts, loader) => loader()),
        };

        const mockSeam = {
            getAvailableSeats: jest.fn().mockResolvedValue(15),
        };

        const mockRecentRepo = {
            recordSearchSafely: jest.fn().mockResolvedValue(undefined),
        };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                SearchTripsUseCase,
                SearchTripsValidator,
                { provide: TripsQueryRepository, useValue: mockRepo },
                { provide: TripsCacheService, useValue: mockCache },
                { provide: SeatAvailabilitySeam, useValue: mockSeam },
                { provide: RecentSearchesRepository, useValue: mockRecentRepo },
            ],
        }).compile();

        useCase = module.get(SearchTripsUseCase);
        tripsRepo = module.get(TripsQueryRepository);
        tripsCache = module.get(TripsCacheService);
        seatSeam = module.get(SeatAvailabilitySeam);
        recentSearchesRepo = module.get(RecentSearchesRepository);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('should execute search, merge availability, apply filters/sorting, and not record recent search for guest users', async () => {
        tripsRepo.findActiveStation
            .mockResolvedValueOnce(mockOriginStation as any)
            .mockResolvedValueOnce(mockDestStation as any);
        tripsRepo.findCandidateTrips.mockResolvedValue([]);

        const mockBasePayload = {
            date_strip: [{ date: '2026-11-20', is_selected: true }],
            raw_trips: [{ trip_id: 'trip-1', departure_time: '08:00' }],
        };
        const mockOpenTrips = [{ trip_id: 'trip-1', departure_time: '08:00', classes: [] }];
        const mockResolved = {
            trips: mockOpenTrips,
            empty_message: '',
            empty_reason_code: '',
            filter_options: { available_train_types: ['VIP'], min_price_piasters: 30000, max_price_piasters: 30000 },
        };

        const baseSpy = jest.spyOn(TripSearchMapper, 'buildBaseDayPayload').mockReturnValue(mockBasePayload as any);
        const mergeSpy = jest.spyOn(TripSearchMapper, 'mergeAvailability').mockResolvedValue(mockOpenTrips as any);
        const filterSpy = jest.spyOn(SearchFilterSortHelper, 'filterSortAndResolve').mockReturnValue(mockResolved as any);

        const result = await useCase.execute({
            origin_station_id: CAI_ID,
            destination_station_id: ASW_ID,
            date: '2026-11-20',
            passengers: 2,
            coach_class: 'FIRST_AC',
            train_type: 'VIP',
            train_number: '  #980 ',
            language: 'en',
        });

        expect(tripsCache.buildSearchKey).toHaveBeenCalledWith({
            originStationId: CAI_ID,
            destinationStationId: ASW_ID,
            date: '2026-11-20',
            passengers: 1,
            coachClass: 'FIRST_AC',
            sortBy: 'base',
            language: 'en',
        });

        expect(baseSpy).toHaveBeenCalledWith(
            [],
            mockOriginStation,
            mockDestStation,
            '2026-11-20',
            'FIRST_AC',
            'en',
            '2026-11-19',
            600,
            '2026-12-18',
            ['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22'],
        );

        expect(recentSearchesRepo.recordSearchSafely).not.toHaveBeenCalled();

        expect(mergeSpy).toHaveBeenCalledWith(
            mockBasePayload.raw_trips,
            CAI_ID,
            ASW_ID,
            2,
            seatSeam,
            '2026-11-19',
            600,
        );

        expect(filterSpy).toHaveBeenCalledWith(
            mockOpenTrips,
            expect.objectContaining({
                normalizedTrainTypes: new Set(['VIP']),
                sortBy: 'departure_asc',
            }),
            '#980',
            'en',
        );

        expect(result).toEqual({
            date_strip: mockBasePayload.date_strip,
            ...mockResolved,
        });
    });

    it('should record recent search asynchronously when user_id is provided', async () => {
        tripsRepo.findActiveStation
            .mockResolvedValueOnce(mockOriginStation as any)
            .mockResolvedValueOnce(mockDestStation as any);
        tripsRepo.findCandidateTrips.mockResolvedValue([]);

        jest.spyOn(TripSearchMapper, 'buildBaseDayPayload').mockReturnValue({ date_strip: [], raw_trips: [] } as any);
        jest.spyOn(TripSearchMapper, 'mergeAvailability').mockResolvedValue([]);
        jest.spyOn(SearchFilterSortHelper, 'filterSortAndResolve').mockReturnValue({
            trips: [],
            empty_message: 'No trips',
            empty_reason_code: 'NO_TRIPS',
            filter_options: {},
        } as any);

        await useCase.execute({
            origin_station_id: CAI_ID,
            destination_station_id: ASW_ID,
            date: '2026-11-20',
            return_date: '2026-11-25',
            passengers: 3,
            coach_class: 'second_ac',
            train_number: '901',
            user_id: USER_ID,
        });

        expect(recentSearchesRepo.recordSearchSafely).toHaveBeenCalledTimes(1);
        expect(recentSearchesRepo.recordSearchSafely).toHaveBeenCalledWith({
            userId: USER_ID,
            originStationId: CAI_ID,
            destinationStationId: ASW_ID,
            departureDate: '2026-11-20',
            returnDate: '2026-11-25',
            isRoundTrip: true,
            coachClass: 'SECOND_AC',
            passengers: 3,
            trainNumber: '901',
        });
    });

    it('should throw validation error when origin and destination stations are identical', async () => {
        await expect(
            useCase.execute({
                origin_station_id: CAI_ID,
                destination_station_id: CAI_ID,
                date: '2026-11-20',
            }),
        ).rejects.toThrow(RpcException);

        expect(tripsCache.getOrLoad).not.toHaveBeenCalled();
    });

    it('should throw validation error when return_date is earlier than departure date', async () => {
        try {
            await useCase.execute({
                origin_station_id: CAI_ID,
                destination_station_id: ASW_ID,
                date: '2026-11-22',
                return_date: '2026-11-20',
            });
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const parsed = JSON.parse(err.getError().message);
            expect(parsed.details[0].code).toBe(FieldErrorCode.FIELD_OUT_OF_RANGE);
        }
    });

    it('should throw STATION_NOT_FOUND when origin station does not exist', async () => {
        tripsRepo.findActiveStation
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(mockDestStation as any);

        try {
            await useCase.execute({
                origin_station_id: CAI_ID,
                destination_station_id: ASW_ID,
                date: '2026-11-20',
            });
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const errorObj = err.getError();
            expect(errorObj.code).toBe(GrpcStatus.NOT_FOUND);
            expect(JSON.parse(errorObj.message).errorCode).toBe(ErrorCode.STATION_NOT_FOUND);
        }
    });

    it('should throw STATION_NOT_FOUND when destination station does not exist', async () => {
        tripsRepo.findActiveStation
            .mockResolvedValueOnce(mockOriginStation as any)
            .mockResolvedValueOnce(null);

        try {
            await useCase.execute({
                origin_station_id: CAI_ID,
                destination_station_id: ASW_ID,
                date: '2026-11-20',
            });
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const errorObj = err.getError();
            expect(errorObj.code).toBe(GrpcStatus.NOT_FOUND);
            expect(JSON.parse(errorObj.message).errorCode).toBe(ErrorCode.STATION_NOT_FOUND);
        }
    });
});