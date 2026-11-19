import { Test, TestingModule } from '@nestjs/testing';
import { RpcException } from '@nestjs/microservices';
import { TripsService } from './trips.service';
import { SearchTripsUseCase } from './use-cases/search-trips.use-case';
import { GetTripDetailsUseCase } from './use-cases/get-trip-details.use-case';
import { SearchReturnTripsUseCase } from './use-cases/search-return-trips.use-case';
import { GetTripStopsUseCase } from './use-cases/get-trip-stops.use-case';
import { GetRecentSearchesUseCase } from './use-cases/get-recent-searches.use-case';
import { PublishTripUseCase } from './use-cases/operator/publish-trip.use-case';
import { UpdateTripFareUseCase } from './use-cases/operator/update-trip-fare.use-case';
import { CancelTripUseCase } from './use-cases/operator/cancel-trip.use-case';
import { GetAuditLogsUseCase } from './use-cases/operator/get-audit-logs.use-case';

describe('TripsService', () => {
    let service: TripsService;
    let searchTripsUseCase: jest.Mocked<SearchTripsUseCase>;
    let getTripDetailsUseCase: jest.Mocked<GetTripDetailsUseCase>;
    let searchReturnTripsUseCase: jest.Mocked<SearchReturnTripsUseCase>;
    let getTripStopsUseCase: jest.Mocked<GetTripStopsUseCase>;
    let getRecentSearchesUseCase: jest.Mocked<GetRecentSearchesUseCase>;
    let publishTripUseCase: jest.Mocked<PublishTripUseCase>;
    let updateTripFareUseCase: jest.Mocked<UpdateTripFareUseCase>;
    let cancelTripUseCase: jest.Mocked<CancelTripUseCase>;
    let getAuditLogsUseCase: jest.Mocked<GetAuditLogsUseCase>;

    beforeEach(async () => {
        const module: TestingModule = await Test.createTestingModule({
            providers: [
                TripsService,
                { provide: SearchTripsUseCase, useValue: { execute: jest.fn() } },
                { provide: GetTripDetailsUseCase, useValue: { execute: jest.fn() } },
                { provide: SearchReturnTripsUseCase, useValue: { execute: jest.fn() } },
                { provide: GetTripStopsUseCase, useValue: { execute: jest.fn() } },
                { provide: GetRecentSearchesUseCase, useValue: { execute: jest.fn() } },
                { provide: PublishTripUseCase, useValue: { execute: jest.fn() } },
                { provide: UpdateTripFareUseCase, useValue: { execute: jest.fn() } },
                { provide: CancelTripUseCase, useValue: { execute: jest.fn() } },
                { provide: GetAuditLogsUseCase, useValue: { execute: jest.fn() } },
            ],
        }).compile();

        service = module.get(TripsService);
        searchTripsUseCase = module.get(SearchTripsUseCase);
        getTripDetailsUseCase = module.get(GetTripDetailsUseCase);
        searchReturnTripsUseCase = module.get(SearchReturnTripsUseCase);
        getTripStopsUseCase = module.get(GetTripStopsUseCase);
        getRecentSearchesUseCase = module.get(GetRecentSearchesUseCase);
        publishTripUseCase = module.get(PublishTripUseCase);
        updateTripFareUseCase = module.get(UpdateTripFareUseCase);
        cancelTripUseCase = module.get(CancelTripUseCase);
        getAuditLogsUseCase = module.get(GetAuditLogsUseCase);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    it('should be defined', () => {
        expect(service).toBeDefined();
    });

    it('should delegate searchTrips to SearchTripsUseCase', async () => {
        const input = {
            origin_station_id: '11111111-1111-4111-8111-111111111111',
            destination_station_id: '22222222-2222-4222-8222-222222222222',
            date: '2026-11-20',
            passengers: 2,
            language: 'ar',
        };
        const expected = { trips: [], date_strip: [] };
        searchTripsUseCase.execute.mockResolvedValue(expected as any);

        const result = await service.searchTrips(input);

        expect(searchTripsUseCase.execute).toHaveBeenCalledTimes(1);
        expect(searchTripsUseCase.execute).toHaveBeenCalledWith(input);
        expect(result).toEqual(expected);
    });

    it('should propagate errors thrown by SearchTripsUseCase', async () => {
        const input = {
            origin_station_id: 'invalid',
            destination_station_id: '22222222-2222-4222-8222-222222222222',
            date: '2026-11-20',
        };
        searchTripsUseCase.execute.mockRejectedValue(new RpcException('Validation failed'));

        await expect(service.searchTrips(input)).rejects.toThrow(RpcException);
    });

    it('should delegate getTripDetails to GetTripDetailsUseCase', async () => {
        const input = {
            trip_id: '11111111-1111-4111-8111-111111111111',
            language: 'en',
        };
        const expected = { trip_id: input.trip_id, stops: [], coaches: [] };
        getTripDetailsUseCase.execute.mockResolvedValue(expected as any);

        const result = await service.getTripDetails(input);

        expect(getTripDetailsUseCase.execute).toHaveBeenCalledTimes(1);
        expect(getTripDetailsUseCase.execute).toHaveBeenCalledWith(input);
        expect(result).toEqual(expected);
    });

    it('should delegate searchReturnTrips to SearchReturnTripsUseCase', async () => {
        const input = {
            outbound_trip_id: '11111111-1111-4111-8111-111111111111',
            outbound_origin_station_id: '22222222-2222-4222-8222-222222222222',
            outbound_destination_station_id: '33333333-3333-4333-8333-333333333333',
            return_date: '2026-11-25',
        };
        const expected = { trips: [], date_strip: [] };
        searchReturnTripsUseCase.execute.mockResolvedValue(expected as any);

        const result = await service.searchReturnTrips(input);

        expect(searchReturnTripsUseCase.execute).toHaveBeenCalledTimes(1);
        expect(searchReturnTripsUseCase.execute).toHaveBeenCalledWith(input);
        expect(result).toEqual(expected);
    });

    it('should delegate getTripStops to GetTripStopsUseCase', async () => {
        const input = {
            trip_id: '11111111-1111-4111-8111-111111111111',
            origin_station_id: '22222222-2222-4222-8222-222222222222',
            destination_station_id: '33333333-3333-4333-8333-333333333333',
        };
        const expected = { trip_id: input.trip_id, stops: [] };
        getTripStopsUseCase.execute.mockResolvedValue(expected as any);

        const result = await service.getTripStops(input);

        expect(getTripStopsUseCase.execute).toHaveBeenCalledTimes(1);
        expect(getTripStopsUseCase.execute).toHaveBeenCalledWith(input);
        expect(result).toEqual(expected);
    });

    it('should delegate getRecentSearches to GetRecentSearchesUseCase', async () => {
        const input = { user_id: 'user-123', language: 'ar' };
        const expected = { items: [] };
        getRecentSearchesUseCase.execute.mockResolvedValue(expected as any);

        const result = await service.getRecentSearches(input);

        expect(getRecentSearchesUseCase.execute).toHaveBeenCalledTimes(1);
        expect(getRecentSearchesUseCase.execute).toHaveBeenCalledWith(input);
        expect(result).toEqual(expected);
    });

    it('should delegate publishTrip to PublishTripUseCase', async () => {
        const input = {
            schedule_id: '11111111-1111-4111-8111-111111111111',
            service_date: '2026-11-25',
            actor_id: 'admin-1',
            actor_role: 'ADMIN',
            reason: 'Holiday extra trip',
            correlation_id: 'corr-1',
        };
        const expected = { success: true, audit_log_id: 'aud-1', entity_id: 'trip-1', message: 'Published' };
        publishTripUseCase.execute.mockResolvedValue(expected);

        const result = await service.publishTrip(input);

        expect(publishTripUseCase.execute).toHaveBeenCalledTimes(1);
        expect(publishTripUseCase.execute).toHaveBeenCalledWith(input);
        expect(result).toEqual(expected);
    });

    it('should delegate updateTripFare to UpdateTripFareUseCase', async () => {
        const input = {
            trip_id: '11111111-1111-4111-8111-111111111111',
            coach_class_code: 'FIRST_AC',
            new_price_piasters: 35000,
            actor_id: 'op-1',
            actor_role: 'OPERATOR',
            reason: 'Seasonal tariff',
            correlation_id: 'corr-2',
        };
        const expected = { success: true, audit_log_id: 'aud-2', entity_id: 'fare-1', message: 'Updated' };
        updateTripFareUseCase.execute.mockResolvedValue(expected);

        const result = await service.updateTripFare(input);

        expect(updateTripFareUseCase.execute).toHaveBeenCalledTimes(1);
        expect(updateTripFareUseCase.execute).toHaveBeenCalledWith(input);
        expect(result).toEqual(expected);
    });

    it('should delegate cancelTrip to CancelTripUseCase', async () => {
        const input = {
            trip_id: '11111111-1111-4111-8111-111111111111',
            actor_id: 'op-1',
            actor_role: 'OPERATOR',
            reason: 'Track maintenance',
            correlation_id: 'corr-3',
        };
        const expected = { success: true, audit_log_id: 'aud-3', entity_id: input.trip_id, message: 'Cancelled' };
        cancelTripUseCase.execute.mockResolvedValue(expected);

        const result = await service.cancelTrip(input);

        expect(cancelTripUseCase.execute).toHaveBeenCalledTimes(1);
        expect(cancelTripUseCase.execute).toHaveBeenCalledWith(input);
        expect(result).toEqual(expected);
    });

    it('should delegate getAuditLogs to GetAuditLogsUseCase', async () => {
        const input = { entity_id: '11111111-1111-4111-8111-111111111111', limit: 10 };
        const expected = { items: [] };
        getAuditLogsUseCase.execute.mockResolvedValue(expected);

        const result = await service.getAuditLogs(input);

        expect(getAuditLogsUseCase.execute).toHaveBeenCalledTimes(1);
        expect(getAuditLogsUseCase.execute).toHaveBeenCalledWith(input);
        expect(result).toEqual(expected);
    });
});