import { Injectable } from '@nestjs/common';
import {
    SearchTripsUseCase,
} from './use-cases/search-trips.use-case';
import {
    GetTripDetailsUseCase,
} from './use-cases/get-trip-details.use-case';
import {
    SearchReturnTripsUseCase,
} from './use-cases/search-return-trips.use-case';
import {
    GetTripStopsUseCase,
} from './use-cases/get-trip-stops.use-case';
import {
    GetRecentSearchesUseCase,
} from './use-cases/get-recent-searches.use-case';
import {
    GetTrainLayoutUseCase,
} from './use-cases/get-train-layout.use-case';
import { PublishTripUseCase } from './use-cases/operator/publish-trip.use-case';
import { UpdateTripFareUseCase } from './use-cases/operator/update-trip-fare.use-case';
import { CancelTripUseCase } from './use-cases/operator/cancel-trip.use-case';
import { GetAuditLogsUseCase } from './use-cases/operator/get-audit-logs.use-case';
import { GetCoachLayoutInput, GetRecentSearchesInput, GetTripDetailsInput, GetTripStopsInput, SearchReturnTripsInput, SearchTripsInput } from './types/trips.types';

@Injectable()
export class TripsService {
    constructor(
        private readonly searchTripsUseCase: SearchTripsUseCase,
        private readonly getTripDetailsUseCase: GetTripDetailsUseCase,
        private readonly searchReturnTripsUseCase: SearchReturnTripsUseCase,
        private readonly getTripStopsUseCase: GetTripStopsUseCase,
        private readonly getRecentSearchesUseCase: GetRecentSearchesUseCase,
        private readonly getTrainLayoutUseCase: GetTrainLayoutUseCase,
        private readonly publishTripUseCase: PublishTripUseCase,
        private readonly updateTripFareUseCase: UpdateTripFareUseCase,
        private readonly cancelTripUseCase: CancelTripUseCase,
        private readonly getAuditLogsUseCase: GetAuditLogsUseCase,
    ) { }

    searchTrips(input: SearchTripsInput) {
        return this.searchTripsUseCase.execute(input);
    }

    getTripDetails(input: GetTripDetailsInput) {
        return this.getTripDetailsUseCase.execute(input);
    }

    searchReturnTrips(input: SearchReturnTripsInput) {
        return this.searchReturnTripsUseCase.execute(input);
    }

    getTripStops(input: GetTripStopsInput) {
        return this.getTripStopsUseCase.execute(input);
    }

    getRecentSearches(input: GetRecentSearchesInput) {
        return this.getRecentSearchesUseCase.execute(input);
    }

    getTrainLayout(input: GetCoachLayoutInput) {
        return this.getTrainLayoutUseCase.execute(input);
    }

    // ==================== OPS-1: Operator Operations & Audit ====================

    publishTrip(input: {
        schedule_id: string;
        service_date: string;
        actor_id: string;
        actor_role?: string;
        reason?: string;
        correlation_id?: string;
    }) {
        return this.publishTripUseCase.execute(input);
    }

    updateTripFare(input: {
        trip_id: string;
        coach_class_code: string;
        new_price_piasters: number;
        actor_id: string;
        actor_role?: string;
        reason?: string;
        correlation_id?: string;
    }) {
        return this.updateTripFareUseCase.execute(input);
    }

    cancelTrip(input: {
        trip_id: string;
        actor_id: string;
        actor_role?: string;
        reason?: string;
        correlation_id?: string;
    }) {
        return this.cancelTripUseCase.execute(input);
    }

    getAuditLogs(input: { entity_id?: string; limit?: number }) {
        return this.getAuditLogsUseCase.execute(input);
    }
}