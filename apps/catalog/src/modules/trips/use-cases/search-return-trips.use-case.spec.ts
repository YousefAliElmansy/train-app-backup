import { Test, TestingModule } from '@nestjs/testing';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode, FieldErrorCode } from '@app/common';
import { SearchReturnTripsUseCase } from './search-return-trips.use-case';
import { TripsQueryRepository } from '../repositories/trips-query.repository';
import { SearchTripsValidator } from '../validators/search-trips.validator';
import { SeatAvailabilitySeam } from '../seams/seat-availability.seam';
import { TripsCacheService } from '../trips-cache.service';
import { CairoTimeHelper } from '../helpers/cairo-time.helper';
import { TripSearchMapper } from '../helpers/trip-search.mapper';
import { SearchFilterSortHelper } from '../helpers/search-filter-sort.helper';

describe('SearchReturnTripsUseCase', () => {
    let useCase: SearchReturnTripsUseCase;
    let tripsRepo: jest.Mocked<TripsQueryRepository>;
    let tripsCache: jest.Mocked<TripsCacheService>;
    let seatSeam: jest.Mocked<SeatAvailabilitySeam>;

    const OUTBOUND_TRIP_ID = '11111111-1111-4111-8111-111111111111';
    const CAI_ID = '22222222-2222-4222-8222-222222222222';
    const ASW_ID = '33333333-3333-4333-8333-333333333333';
    const OTHER_STATION_ID = '44444444-4444-4444-8444-444444444444';

    const mockOutboundTrip = {
        id: OUTBOUND_TRIP_ID,
        serviceDate: '2026-11-20',
        delayMinutes: 15,
        schedule: {
            stops: [
                { stationId: CAI_ID, stopOrder: 1, dayOffset: 0, departureTime: '08:00:00', arrivalTime: null },
                { stationId: ASW_ID, stopOrder: 5, dayOffset: 0, departureTime: null, arrivalTime: '20:00:00' },
            ],
        },
    };

    const mockStationAsw = { id: ASW_ID, code: 'ASW', name_en: 'Aswan', name_ar: 'أسوان' };
    const mockStationCai = { id: CAI_ID, code: 'CAI', name_en: 'Cairo', name_ar: 'القاهرة' };

    beforeEach(async () => {
        jest.spyOn(CairoTimeHelper, 'getNowInfo').mockReturnValue({
            cairoDateStr: '2026-11-19',
            cairoMinutesNow: 600,
        } as any);

        const mockRepo = {
            findTripWithStopsById: jest.fn(),
            findActiveStation: jest.fn(),
            findCandidateTrips: jest.fn(),
        };

        const mockCache = {
            buildSearchKey: jest.fn().mockReturnValue('search:return:key'),
            buildSearchEpochKey: jest.fn().mockReturnValue('search:return:epoch'),
            getOrLoad: jest.fn().mockImplementation((_opts, loader) => loader()),
        };

        const mockSeam = {
            getAvailableSeats: jest.fn().mockResolvedValue(20),
        };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                SearchReturnTripsUseCase,
                SearchTripsValidator,
                { provide: TripsQueryRepository, useValue: mockRepo },
                { provide: TripsCacheService, useValue: mockCache },
                { provide: SeatAvailabilitySeam, useValue: mockSeam },
            ],
        }).compile();

        useCase = module.get(SearchReturnTripsUseCase);
        tripsRepo = module.get(TripsQueryRepository);
        tripsCache = module.get(TripsCacheService);
        seatSeam = module.get(SeatAvailabilitySeam);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('should reverse origin/destination stations and return resolved return trips', async () => {
        tripsRepo.findTripWithStopsById.mockResolvedValue(mockOutboundTrip as any);
        tripsRepo.findActiveStation
            .mockResolvedValueOnce(mockStationAsw as any) // retOrigin = outbound destination (ASW)
            .mockResolvedValueOnce(mockStationCai as any); // retDest = outbound origin (CAI)
        tripsRepo.findCandidateTrips.mockResolvedValue([]);

        const mockBasePayload = {
            date_strip: [{ date: '2026-11-22', is_selected: true }],
            raw_trips: [{ trip_id: 'ret-1', departure_date: '2026-11-22', departure_time: '09:00' }],
        };
        const mockOpenTrips = [{ trip_id: 'ret-1', departure_date: '2026-11-22', departure_time: '09:00', classes: [] }];
        const mockResolved = {
            trips: mockOpenTrips,
            empty_message: '',
            empty_reason_code: '',
            filter_options: { available_train_types: [], min_price_piasters: 0, max_price_piasters: 0 },
        };

        const baseSpy = jest.spyOn(TripSearchMapper, 'buildBaseDayPayload').mockReturnValue(mockBasePayload as any);
        const mergeSpy = jest.spyOn(TripSearchMapper, 'mergeAvailability').mockResolvedValue(mockOpenTrips as any);
        const filterSpy = jest.spyOn(SearchFilterSortHelper, 'filterReturnAndResolve').mockReturnValue(mockResolved as any);

        const result = await useCase.execute({
            outbound_trip_id: OUTBOUND_TRIP_ID,
            outbound_origin_station_id: CAI_ID,
            outbound_destination_station_id: ASW_ID,
            return_date: '2026-11-22',
            passengers: 2,
            coach_class: 'FIRST_AC',
            language: 'en',
        });

        // Verify reversed stations in repository lookup
        expect(tripsRepo.findActiveStation).toHaveBeenNthCalledWith(1, ASW_ID);
        expect(tripsRepo.findActiveStation).toHaveBeenNthCalledWith(2, CAI_ID);

        // Verify minSelectableDate = outbound boarding date ('2026-11-20')
        expect(baseSpy).toHaveBeenCalledWith(
            [],
            mockStationAsw,
            mockStationCai,
            '2026-11-22',
            'FIRST_AC',
            'en',
            '2026-11-19',
            600,
            '2026-12-18',
            ['2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24'],
            '2026-11-20',
        );

        expect(mergeSpy).toHaveBeenCalledWith(
            mockBasePayload.raw_trips,
            ASW_ID,
            CAI_ID,
            2,
            seatSeam,
            '2026-11-19',
            600,
        );

        // Outbound arrival mins = 20:00 (1200) + 15 delay = 1215
        expect(filterSpy).toHaveBeenCalledWith(
            mockOpenTrips,
            expect.objectContaining({ sortBy: 'departure_asc' }),
            '2026-11-20',
            1215,
            'en',
        );

        expect(result).toEqual({
            date_strip: mockBasePayload.date_strip,
            ...mockResolved,
        });
    });

    it('should throw VALIDATION_FAILED when outbound UUIDs are invalid', async () => {
        await expect(
            useCase.execute({
                outbound_trip_id: 'bad-uuid',
                outbound_origin_station_id: CAI_ID,
                outbound_destination_station_id: ASW_ID,
                return_date: '2026-11-22',
            }),
        ).rejects.toThrow(RpcException);

        expect(tripsRepo.findTripWithStopsById).not.toHaveBeenCalled();
    });

    it('should throw NOT_FOUND when outbound trip does not exist', async () => {
        tripsRepo.findTripWithStopsById.mockResolvedValue(null);

        try {
            await useCase.execute({
                outbound_trip_id: OUTBOUND_TRIP_ID,
                outbound_origin_station_id: CAI_ID,
                outbound_destination_station_id: ASW_ID,
                return_date: '2026-11-22',
            });
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const errorObj = err.getError();
            expect(errorObj.code).toBe(GrpcStatus.NOT_FOUND);
            expect(JSON.parse(errorObj.message).errorCode).toBe(ErrorCode.TRIP_NOT_FOUND);
        }
    });

    it('should throw FIELD_NOT_ALLOWED when outbound segment stops are invalid or reversed', async () => {
        tripsRepo.findTripWithStopsById.mockResolvedValue(mockOutboundTrip as any);

        // Reversed segment
        await expect(
            useCase.execute({
                outbound_trip_id: OUTBOUND_TRIP_ID,
                outbound_origin_station_id: ASW_ID,
                outbound_destination_station_id: CAI_ID,
                return_date: '2026-11-22',
            }),
        ).rejects.toThrow(RpcException);

        // Station not on route
        await expect(
            useCase.execute({
                outbound_trip_id: OUTBOUND_TRIP_ID,
                outbound_origin_station_id: OTHER_STATION_ID,
                outbound_destination_station_id: ASW_ID,
                return_date: '2026-11-22',
            }),
        ).rejects.toThrow(RpcException);
    });

    it('should throw validation error when return_date is missing, malformed, or before outbound boarding date', async () => {
        tripsRepo.findTripWithStopsById.mockResolvedValue(mockOutboundTrip as any);

        // Missing return_date
        await expect(
            useCase.execute({
                outbound_trip_id: OUTBOUND_TRIP_ID,
                outbound_origin_station_id: CAI_ID,
                outbound_destination_station_id: ASW_ID,
                return_date: '',
            }),
        ).rejects.toThrow(RpcException);

        // Before outbound boarding date (2026-11-19 < 2026-11-20)
        try {
            await useCase.execute({
                outbound_trip_id: OUTBOUND_TRIP_ID,
                outbound_origin_station_id: CAI_ID,
                outbound_destination_station_id: ASW_ID,
                return_date: '2026-11-19',
            });
            fail('Expected RpcException');
        } catch (err: any) {
            const parsed = JSON.parse(err.getError().message);
            expect(parsed.details[0].code).toBe(FieldErrorCode.FIELD_OUT_OF_RANGE);
        }
    });

    it('should throw STATION_NOT_FOUND when either return station is inactive or missing', async () => {
        tripsRepo.findTripWithStopsById.mockResolvedValue(mockOutboundTrip as any);
        tripsRepo.findActiveStation
            .mockResolvedValueOnce(mockStationAsw as any)
            .mockResolvedValueOnce(null);

        try {
            await useCase.execute({
                outbound_trip_id: OUTBOUND_TRIP_ID,
                outbound_origin_station_id: CAI_ID,
                outbound_destination_station_id: ASW_ID,
                return_date: '2026-11-22',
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