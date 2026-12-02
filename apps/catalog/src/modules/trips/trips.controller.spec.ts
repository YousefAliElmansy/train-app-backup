import { TripsController } from './trips.controller';
import { TripsService } from './trips.service';
import { TripsCacheService } from './trips-cache.service';

describe('TripsController', () => {
    let controller: TripsController;
    let tripsServiceMock: {
        searchTrips: jest.Mock;
        getTripDetails: jest.Mock;
        searchReturnTrips: jest.Mock;
        getTripStops: jest.Mock;
        getRecentSearches: jest.Mock;
        getTrainLayout: jest.Mock;
        publishTrip: jest.Mock;
        updateTripFare: jest.Mock;
        cancelTrip: jest.Mock;
        getAuditLogs: jest.Mock;
    };
    let tripsCacheMock: {
        getAvailabilityHealth: jest.Mock;
    };

    beforeEach(() => {
        tripsServiceMock = {
            searchTrips: jest.fn().mockResolvedValue({ trips: [] }),
            getTripDetails: jest.fn().mockResolvedValue({ trip: { id: 'trip-905' } }),
            searchReturnTrips: jest.fn().mockResolvedValue({ trips: [] }),
            getTripStops: jest.fn().mockResolvedValue({ stops: [] }),
            getRecentSearches: jest.fn().mockResolvedValue({ searches: [] }),
            getTrainLayout: jest.fn().mockResolvedValue({ coaches: [] }),
            publishTrip: jest.fn().mockResolvedValue({ published: true }),
            updateTripFare: jest.fn().mockResolvedValue({ updated: true }),
            cancelTrip: jest.fn().mockResolvedValue({ cancelled: true }),
            getAuditLogs: jest.fn().mockResolvedValue({ logs: [] }),
        };

        tripsCacheMock = {
            getAvailabilityHealth: jest.fn().mockResolvedValue({ status: 'OK' }),
        };

        controller = new TripsController(
            tripsServiceMock as unknown as TripsService,
            tripsCacheMock as unknown as TripsCacheService,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('should delegate searchTrips to TripsService.searchTrips', async () => {
        const input = {
            origin_station_id: 'CAI-RMS',
            destination_station_id: 'ALX-SDG',
            date: '2026-12-15',
        } as any;

        const result = await controller.searchTrips(input);

        expect(tripsServiceMock.searchTrips).toHaveBeenCalledWith(input);
        expect(result).toEqual({ trips: [] });
    });

    it('should delegate getTripDetails to TripsService.getTripDetails', async () => {
        const input = { trip_id: 'trip-905' } as any;

        const result = await controller.getTripDetails(input);

        expect(tripsServiceMock.getTripDetails).toHaveBeenCalledWith(input);
        expect(result).toEqual({ trip: { id: 'trip-905' } });
    });

    it('should delegate searchReturnTrips to TripsService.searchReturnTrips', async () => {
        const input = {
            origin_station_id: 'ALX-SDG',
            destination_station_id: 'CAI-RMS',
            date: '2026-12-16',
        } as any;

        const result = await controller.searchReturnTrips(input);

        expect(tripsServiceMock.searchReturnTrips).toHaveBeenCalledWith(input);
        expect(result).toEqual({ trips: [] });
    });

    it('should delegate getTripStops to TripsService.getTripStops', async () => {
        const input = { trip_id: 'trip-905' } as any;

        const result = await controller.getTripStops(input);

        expect(tripsServiceMock.getTripStops).toHaveBeenCalledWith(input);
        expect(result).toEqual({ stops: [] });
    });

    it('should delegate getRecentSearches to TripsService.getRecentSearches', async () => {
        const input = { traveller_id: 'traveller-1', limit: 5 } as any;

        const result = await controller.getRecentSearches(input);

        expect(tripsServiceMock.getRecentSearches).toHaveBeenCalledWith(input);
        expect(result).toEqual({ searches: [] });
    });

    it('should delegate getCoachLayout to TripsService.getTrainLayout', async () => {
        const input = { layout_id: 'layout-talgo-1', layout_version: 2 };

        const result = await controller.getCoachLayout(input);

        expect(tripsServiceMock.getTrainLayout).toHaveBeenCalledWith(input);
        expect(result).toEqual({ coaches: [] });
    });

    it('should delegate getAvailabilityHealth to TripsCacheService.getAvailabilityHealth', async () => {
        const result = await controller.getAvailabilityHealth();

        expect(tripsCacheMock.getAvailabilityHealth).toHaveBeenCalledTimes(1);
        expect(result).toEqual({ status: 'OK' });
    });

    it('should delegate publishTrip to TripsService.publishTrip', async () => {
        const input = {
            schedule_id: 'sched-1',
            service_date: '2026-12-15',
            actor_id: 'admin-1',
            actor_role: 'OPERATOR',
            reason: 'Daily schedule publish',
            correlation_id: 'corr-pub-1',
        };

        const result = await controller.publishTrip(input);

        expect(tripsServiceMock.publishTrip).toHaveBeenCalledWith(input);
        expect(result).toEqual({ published: true });
    });

    it('should delegate updateTripFare to TripsService.updateTripFare', async () => {
        const input = {
            trip_id: 'trip-905',
            coach_class_code: 'FIRST_AC',
            new_price_piasters: 17500,
            actor_id: 'admin-1',
            actor_role: 'PRICING_MANAGER',
            reason: 'Seasonal fare adjustment',
            correlation_id: 'corr-fare-1',
        };

        const result = await controller.updateTripFare(input);

        expect(tripsServiceMock.updateTripFare).toHaveBeenCalledWith(input);
        expect(result).toEqual({ updated: true });
    });

    it('should delegate cancelTrip to TripsService.cancelTrip', async () => {
        const input = {
            trip_id: 'trip-905',
            actor_id: 'ops-1',
            actor_role: 'DISPATCHER',
            reason: 'Track maintenance',
            correlation_id: 'corr-cancel-trip-1',
        };

        const result = await controller.cancelTrip(input);

        expect(tripsServiceMock.cancelTrip).toHaveBeenCalledWith(input);
        expect(result).toEqual({ cancelled: true });
    });

    it('should delegate getAuditLogs to TripsService.getAuditLogs', async () => {
        const input = { entity_id: 'trip-905', limit: 20 };

        const result = await controller.getAuditLogs(input);

        expect(tripsServiceMock.getAuditLogs).toHaveBeenCalledWith(input);
        expect(result).toEqual({ logs: [] });
    });
})