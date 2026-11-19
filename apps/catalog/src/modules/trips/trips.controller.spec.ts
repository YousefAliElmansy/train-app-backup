import { Test, TestingModule } from '@nestjs/testing';
import { TripsController } from './trips.controller';
import { TripsService } from './trips.service';

describe('TripsController', () => {
    let controller: TripsController;
    let tripsService: jest.Mocked<TripsService>;

    beforeEach(async () => {
        const mockTripsService = {
            searchTrips: jest.fn(),
            getTripDetails: jest.fn(),
            searchReturnTrips: jest.fn(),
            getTripStops: jest.fn(),
            getRecentSearches: jest.fn(),
            publishTrip: jest.fn(),
            updateTripFare: jest.fn(),
            cancelTrip: jest.fn(),
            getAuditLogs: jest.fn(),
        };

        const module: TestingModule = await Test.createTestingModule({
            controllers: [TripsController],
            providers: [
                { provide: TripsService, useValue: mockTripsService },
            ],
        }).compile();

        controller = module.get(TripsController);
        tripsService = module.get(TripsService);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    it('should be defined', () => {
        expect(controller).toBeDefined();
    });

    it('should delegate searchTrips to TripsService.searchTrips', async () => {
        const payload = {
            origin_station_id: '11111111-1111-4111-8111-111111111111',
            destination_station_id: '22222222-2222-4222-8222-222222222222',
            date: '2026-11-20',
            passengers: 2,
            language: 'ar',
        };
        const expected = { trips: [], date_strip: [] };
        tripsService.searchTrips.mockResolvedValue(expected as any);

        const result = await controller.searchTrips(payload);

        expect(tripsService.searchTrips).toHaveBeenCalledTimes(1);
        expect(tripsService.searchTrips).toHaveBeenCalledWith(payload);
        expect(result).toEqual(expected);
    });

    it('should delegate getTripDetails to TripsService.getTripDetails', async () => {
        const payload = {
            trip_id: '11111111-1111-4111-8111-111111111111',
            language: 'en',
        };
        const expected = { trip_id: payload.trip_id, stops: [], coaches: [] };
        tripsService.getTripDetails.mockResolvedValue(expected as any);

        const result = await controller.getTripDetails(payload);

        expect(tripsService.getTripDetails).toHaveBeenCalledTimes(1);
        expect(tripsService.getTripDetails).toHaveBeenCalledWith(payload);
        expect(result).toEqual(expected);
    });

    it('should delegate searchReturnTrips to TripsService.searchReturnTrips', async () => {
        const payload = {
            outbound_trip_id: '11111111-1111-4111-8111-111111111111',
            outbound_origin_station_id: '22222222-2222-4222-8222-222222222222',
            outbound_destination_station_id: '33333333-3333-4333-8333-333333333333',
            return_date: '2026-11-25',
        };
        const expected = { trips: [], date_strip: [] };
        tripsService.searchReturnTrips.mockResolvedValue(expected as any);

        const result = await controller.searchReturnTrips(payload);

        expect(tripsService.searchReturnTrips).toHaveBeenCalledTimes(1);
        expect(tripsService.searchReturnTrips).toHaveBeenCalledWith(payload);
        expect(result).toEqual(expected);
    });

    it('should delegate getTripStops to TripsService.getTripStops', async () => {
        const payload = {
            trip_id: '11111111-1111-4111-8111-111111111111',
            origin_station_id: '22222222-2222-4222-8222-222222222222',
            destination_station_id: '33333333-3333-4333-8333-333333333333',
        };
        const expected = { trip_id: payload.trip_id, stops: [] };
        tripsService.getTripStops.mockResolvedValue(expected as any);

        const result = await controller.getTripStops(payload);

        expect(tripsService.getTripStops).toHaveBeenCalledTimes(1);
        expect(tripsService.getTripStops).toHaveBeenCalledWith(payload);
        expect(result).toEqual(expected);
    });

    it('should delegate getRecentSearches to TripsService.getRecentSearches', async () => {
        const payload = { user_id: 'user-123', language: 'ar' };
        const expected = { items: [] };
        tripsService.getRecentSearches.mockResolvedValue(expected as any);

        const result = await controller.getRecentSearches(payload);

        expect(tripsService.getRecentSearches).toHaveBeenCalledTimes(1);
        expect(tripsService.getRecentSearches).toHaveBeenCalledWith(payload);
        expect(result).toEqual(expected);
    });

    it('should delegate publishTrip to TripsService.publishTrip', async () => {
        const payload = {
            schedule_id: '11111111-1111-4111-8111-111111111111',
            service_date: '2026-11-25',
            actor_id: 'admin-1',
            actor_role: 'ADMIN',
            reason: 'Holiday extra trip',
            correlation_id: 'corr-1',
        };
        const expected = { success: true, audit_log_id: 'aud-1', entity_id: 'trip-1', message: 'Published' };
        tripsService.publishTrip.mockResolvedValue(expected);

        const result = await controller.publishTrip(payload);

        expect(tripsService.publishTrip).toHaveBeenCalledTimes(1);
        expect(tripsService.publishTrip).toHaveBeenCalledWith(payload);
        expect(result).toEqual(expected);
    });

    it('should delegate updateTripFare to TripsService.updateTripFare', async () => {
        const payload = {
            trip_id: '11111111-1111-4111-8111-111111111111',
            coach_class_code: 'FIRST_AC',
            new_price_piasters: 35000,
            actor_id: 'op-1',
            actor_role: 'OPERATOR',
            reason: 'Seasonal tariff',
            correlation_id: 'corr-2',
        };
        const expected = { success: true, audit_log_id: 'aud-2', entity_id: 'fare-1', message: 'Updated' };
        tripsService.updateTripFare.mockResolvedValue(expected);

        const result = await controller.updateTripFare(payload);

        expect(tripsService.updateTripFare).toHaveBeenCalledTimes(1);
        expect(tripsService.updateTripFare).toHaveBeenCalledWith(payload);
        expect(result).toEqual(expected);
    });

    it('should delegate cancelTrip to TripsService.cancelTrip', async () => {
        const payload = {
            trip_id: '11111111-1111-4111-8111-111111111111',
            actor_id: 'op-1',
            actor_role: 'OPERATOR',
            reason: 'Track maintenance',
            correlation_id: 'corr-3',
        };
        const expected = { success: true, audit_log_id: 'aud-3', entity_id: payload.trip_id, message: 'Cancelled' };
        tripsService.cancelTrip.mockResolvedValue(expected);

        const result = await controller.cancelTrip(payload);

        expect(tripsService.cancelTrip).toHaveBeenCalledTimes(1);
        expect(tripsService.cancelTrip).toHaveBeenCalledWith(payload);
        expect(result).toEqual(expected);
    });

    it('should delegate getAuditLogs to TripsService.getAuditLogs', async () => {
        const payload = { entity_id: '11111111-1111-4111-8111-111111111111', limit: 15 };
        const expected = { items: [] };
        tripsService.getAuditLogs.mockResolvedValue(expected);

        const result = await controller.getAuditLogs(payload);

        expect(tripsService.getAuditLogs).toHaveBeenCalledTimes(1);
        expect(tripsService.getAuditLogs).toHaveBeenCalledWith(payload);
        expect(result).toEqual(expected);
    });
});