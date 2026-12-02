import { TripsService } from './trips.service';
import { SearchTripsUseCase } from './use-cases/search-trips.use-case';
import { GetTripDetailsUseCase } from './use-cases/get-trip-details.use-case';
import { SearchReturnTripsUseCase } from './use-cases/search-return-trips.use-case';
import { GetTripStopsUseCase } from './use-cases/get-trip-stops.use-case';
import { GetRecentSearchesUseCase } from './use-cases/get-recent-searches.use-case';
import { GetTrainLayoutUseCase } from './use-cases/get-train-layout.use-case';
import { PublishTripUseCase } from './use-cases/operator/publish-trip.use-case';
import { UpdateTripFareUseCase } from './use-cases/operator/update-trip-fare.use-case';
import { CancelTripUseCase } from './use-cases/operator/cancel-trip.use-case';
import { GetAuditLogsUseCase } from './use-cases/operator/get-audit-logs.use-case';

describe('TripsService', () => {
    let service: TripsService;
    let searchTripsUseCaseMock: { execute: jest.Mock };
    let getTripDetailsUseCaseMock: { execute: jest.Mock };
    let searchReturnTripsUseCaseMock: { execute: jest.Mock };
    let getTripStopsUseCaseMock: { execute: jest.Mock };
    let getRecentSearchesUseCaseMock: { execute: jest.Mock };
    let getTrainLayoutUseCaseMock: { execute: jest.Mock };
    let publishTripUseCaseMock: { execute: jest.Mock };
    let updateTripFareUseCaseMock: { execute: jest.Mock };
    let cancelTripUseCaseMock: { execute: jest.Mock };
    let getAuditLogsUseCaseMock: { execute: jest.Mock };

    beforeEach(() => {
        searchTripsUseCaseMock = { execute: jest.fn().mockResolvedValue({ trips: [] }) };
        getTripDetailsUseCaseMock = {
            execute: jest.fn().mockResolvedValue({ trip: { id: 'trip-905' } }),
        };
        searchReturnTripsUseCaseMock = { execute: jest.fn().mockResolvedValue({ trips: [] }) };
        getTripStopsUseCaseMock = { execute: jest.fn().mockResolvedValue({ stops: [] }) };
        getRecentSearchesUseCaseMock = { execute: jest.fn().mockResolvedValue({ searches: [] }) };
        getTrainLayoutUseCaseMock = { execute: jest.fn().mockResolvedValue({ coaches: [] }) };
        publishTripUseCaseMock = { execute: jest.fn().mockResolvedValue({ published: true }) };
        updateTripFareUseCaseMock = { execute: jest.fn().mockResolvedValue({ updated: true }) };
        cancelTripUseCaseMock = { execute: jest.fn().mockResolvedValue({ cancelled: true }) };
        getAuditLogsUseCaseMock = { execute: jest.fn().mockResolvedValue({ logs: [] }) };

        service = new TripsService(
            searchTripsUseCaseMock as unknown as SearchTripsUseCase,
            getTripDetailsUseCaseMock as unknown as GetTripDetailsUseCase,
            searchReturnTripsUseCaseMock as unknown as SearchReturnTripsUseCase,
            getTripStopsUseCaseMock as unknown as GetTripStopsUseCase,
            getRecentSearchesUseCaseMock as unknown as GetRecentSearchesUseCase,
            getTrainLayoutUseCaseMock as unknown as GetTrainLayoutUseCase,
            publishTripUseCaseMock as unknown as PublishTripUseCase,
            updateTripFareUseCaseMock as unknown as UpdateTripFareUseCase,
            cancelTripUseCaseMock as unknown as CancelTripUseCase,
            getAuditLogsUseCaseMock as unknown as GetAuditLogsUseCase,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('should delegate searchTrips to SearchTripsUseCase.execute', async () => {
        const input = {
            origin_station_id: 'CAI-RMS',
            destination_station_id: 'ALX-SDG',
            date: '2026-12-15',
        } as any;

        const result = await service.searchTrips(input);

        expect(searchTripsUseCaseMock.execute).toHaveBeenCalledWith(input);
        expect(result).toEqual({ trips: [] });
    });

    it('should delegate getTripDetails to GetTripDetailsUseCase.execute', async () => {
        const input = { trip_id: 'trip-905' } as any;

        const result = await service.getTripDetails(input);

        expect(getTripDetailsUseCaseMock.execute).toHaveBeenCalledWith(input);
        expect(result).toEqual({ trip: { id: 'trip-905' } });
    });

    it('should delegate searchReturnTrips to SearchReturnTripsUseCase.execute', async () => {
        const input = {
            origin_station_id: 'ALX-SDG',
            destination_station_id: 'CAI-RMS',
            date: '2026-12-16',
        } as any;

        const result = await service.searchReturnTrips(input);

        expect(searchReturnTripsUseCaseMock.execute).toHaveBeenCalledWith(input);
        expect(result).toEqual({ trips: [] });
    });

    it('should delegate getTripStops to GetTripStopsUseCase.execute', async () => {
        const input = { trip_id: 'trip-905' } as any;

        const result = await service.getTripStops(input);

        expect(getTripStopsUseCaseMock.execute).toHaveBeenCalledWith(input);
        expect(result).toEqual({ stops: [] });
    });

    it('should delegate getRecentSearches to GetRecentSearchesUseCase.execute', async () => {
        const input = { traveller_id: 'traveller-1', limit: 10 } as any;

        const result = await service.getRecentSearches(input);

        expect(getRecentSearchesUseCaseMock.execute).toHaveBeenCalledWith(input);
        expect(result).toEqual({ searches: [] });
    });

    it('should delegate getTrainLayout to GetTrainLayoutUseCase.execute', async () => {
        const input = { layout_id: 'layout-talgo-1', layout_version: 1 } as any;

        const result = await service.getTrainLayout(input);

        expect(getTrainLayoutUseCaseMock.execute).toHaveBeenCalledWith(input);
        expect(result).toEqual({ coaches: [] });
    });

    it('should delegate publishTrip to PublishTripUseCase.execute', async () => {
        const input = {
            schedule_id: 'sched-1',
            service_date: '2026-12-15',
            actor_id: 'admin-1',
            actor_role: 'OPERATOR',
            reason: 'Publish daily trip',
            correlation_id: 'corr-1',
        };

        const result = await service.publishTrip(input);

        expect(publishTripUseCaseMock.execute).toHaveBeenCalledWith(input);
        expect(result).toEqual({ published: true });
    });

    it('should delegate updateTripFare to UpdateTripFareUseCase.execute', async () => {
        const input = {
            trip_id: 'trip-905',
            coach_class_code: 'FIRST_AC',
            new_price_piasters: 18000,
            actor_id: 'admin-1',
            actor_role: 'PRICING_MANAGER',
            reason: 'Fare update',
            correlation_id: 'corr-2',
        };

        const result = await service.updateTripFare(input);

        expect(updateTripFareUseCaseMock.execute).toHaveBeenCalledWith(input);
        expect(result).toEqual({ updated: true });
    });

    it('should delegate cancelTrip to CancelTripUseCase.execute', async () => {
        const input = {
            trip_id: 'trip-905',
            actor_id: 'ops-1',
            actor_role: 'DISPATCHER',
            reason: 'Service interruption',
            correlation_id: 'corr-3',
        };

        const result = await service.cancelTrip(input);

        expect(cancelTripUseCaseMock.execute).toHaveBeenCalledWith(input);
        expect(result).toEqual({ cancelled: true });
    });

    it('should delegate getAuditLogs to GetAuditLogsUseCase.execute', async () => {
        const input = { entity_id: 'trip-905', limit: 50 };

        const result = await service.getAuditLogs(input);

        expect(getAuditLogsUseCaseMock.execute).toHaveBeenCalledWith(input);
        expect(result).toEqual({ logs: [] });
    });
});