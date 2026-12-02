import { Controller } from '@nestjs/common';
import { GrpcMethod } from '@nestjs/microservices';
import { TripsService } from './trips.service';
import {
    GetRecentSearchesInput,
    GetTripDetailsInput,
    GetTripStopsInput,
    SearchReturnTripsInput,
    SearchTripsInput,
} from './types/trips.types';
import { TripsCacheService } from './trips-cache.service';

@Controller()
export class TripsController {
    constructor(
        private readonly tripsService: TripsService,
        private readonly tripsCache: TripsCacheService
    ) { }

    @GrpcMethod('CatalogService', 'SearchTrips')
    searchTrips(data: SearchTripsInput) {
        return this.tripsService.searchTrips(data);
    }

    @GrpcMethod('CatalogService', 'GetTripDetails')
    getTripDetails(data: GetTripDetailsInput) {
        return this.tripsService.getTripDetails(data);
    }

    @GrpcMethod('CatalogService', 'SearchReturnTrips')
    searchReturnTrips(data: SearchReturnTripsInput) {
        return this.tripsService.searchReturnTrips(data);
    }

    @GrpcMethod('CatalogService', 'GetTripStops')
    getTripStops(data: GetTripStopsInput) {
        return this.tripsService.getTripStops(data);
    }

    @GrpcMethod('CatalogService', 'GetRecentSearches')
    getRecentSearches(data: GetRecentSearchesInput) {
        return this.tripsService.getRecentSearches(data);
    }

    @GrpcMethod('CatalogService', 'GetCoachLayout')
    getCoachLayout(data: {
        layoutId?: string;
        layout_id?: string;
        layoutVersion?: number;
        layout_version?: number;
    }) {
        return this.tripsService.getTrainLayout(data);
    }

    // ==================== SEAT-4: Availability & Cache Health ====================

    @GrpcMethod('CatalogService', 'GetAvailabilityHealth')
    getAvailabilityHealth() {
        return this.tripsCache.getAvailabilityHealth();
    }

    // ==================== OPS-1: Operator Operations & Audit ====================

    @GrpcMethod('CatalogService', 'PublishTrip')
    publishTrip(data: {
        schedule_id: string;
        service_date: string;
        actor_id: string;
        actor_role?: string;
        reason?: string;
        correlation_id?: string;
    }) {
        return this.tripsService.publishTrip(data);
    }

    @GrpcMethod('CatalogService', 'UpdateTripFare')
    updateTripFare(data: {
        trip_id: string;
        coach_class_code: string;
        new_price_piasters: number;
        actor_id: string;
        actor_role?: string;
        reason?: string;
        correlation_id?: string;
    }) {
        return this.tripsService.updateTripFare(data);
    }

    @GrpcMethod('CatalogService', 'CancelTrip')
    cancelTrip(data: {
        trip_id: string;
        actor_id: string;
        actor_role?: string;
        reason?: string;
        correlation_id?: string;
    }) {
        return this.tripsService.cancelTrip(data);
    }

    @GrpcMethod('CatalogService', 'GetAuditLogs')
    getAuditLogs(data: { entity_id?: string; limit?: number }) {
        return this.tripsService.getAuditLogs(data);
    }
}