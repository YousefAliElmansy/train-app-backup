import { Observable } from 'rxjs';
import { Metadata } from '@grpc/grpc-js';

export interface CatalogGrpcService {
    getStations(
        data: {
            query?: string;
            language?: string;
            correlation_id?: string;
        },
        metadata?: Metadata,
    ): Observable<any>;

    searchTrips(
        data: {
            origin_station_id: string;
            destination_station_id: string;
            date: string;
            passengers?: number;
            coach_class?: string;
            train_type?: string;
            train_types?: string[];
            train_number?: string;
            departure_time_from?: string;
            departure_time_to?: string;
            max_price_piasters?: number;
            return_date?: string;
            sort_by?: string;
            language?: string;
            correlation_id?: string;
            user_id?: string;
        },
        metadata?: Metadata,
    ): Observable<any>;

    searchReturnTrips(
        data: {
            outbound_trip_id: string;
            outbound_origin_station_id: string;
            outbound_destination_station_id: string;
            return_date: string;
            passengers?: number;
            coach_class?: string;
            train_types?: string[];
            departure_time_from?: string;
            departure_time_to?: string;
            max_price_piasters?: number;
            sort_by?: string;
            language?: string;
            correlation_id?: string;
            user_id?: string;
        },
        metadata?: Metadata,
    ): Observable<any>;

    getTripStops(
        data: {
            trip_id: string;
            origin_station_id: string;
            destination_station_id: string;
            language?: string;
            correlation_id?: string;
        },
        metadata?: Metadata,
    ): Observable<any>;

    getRecentSearches(
        data: {
            user_id: string;
            language?: string;
            correlation_id?: string;
        },
        metadata?: Metadata,
    ): Observable<any>;

    getTripDetails(
        data: {
            trip_id: string;
            origin_station_id?: string;
            destination_station_id?: string;
            language?: string;
            correlation_id?: string;
        },
        metadata?: Metadata,
    ): Observable<any>;

    publishTrip(
        data: {
            schedule_id: string;
            service_date: string;
            actor_id: string;
            actor_role: string;
            reason?: string;
            correlation_id?: string;
        },
        metadata?: Metadata,
    ): Observable<any>;

    updateTripFare(
        data: {
            trip_id: string;
            coach_class_code: string;
            new_price_piasters: number;
            actor_id: string;
            actor_role: string;
            reason?: string;
            correlation_id?: string;
        },
        metadata?: Metadata,
    ): Observable<any>;

    cancelTrip(
        data: {
            trip_id: string;
            actor_id: string;
            actor_role: string;
            reason: string;
            correlation_id?: string;
        },
        metadata?: Metadata,
    ): Observable<any>;

    getAuditLogs(
        data: {
            entity_id?: string;
            limit?: number;
            correlation_id?: string;
        },
        metadata?: Metadata,
    ): Observable<any>;
}