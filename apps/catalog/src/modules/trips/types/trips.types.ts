export interface TripQueryContext {
    language?: string;
    correlation_id?: string;
    user_id?: string;
}

export interface GetRecentSearchesInput {
    user_id: string;
    language?: string;
    correlation_id?: string;
}

export interface GetCoachLayoutInput {
    layoutId?: string;
    layout_id?: string;
    layoutVersion?: number;
    layout_version?: number;
}

export interface GetTripDetailsInput extends TripQueryContext {
    trip_id: string;
    origin_station_id?: string;
    destination_station_id?: string;
}

export interface GetTripStopsInput extends TripQueryContext {
    trip_id: string;
    origin_station_id: string;
    destination_station_id: string;
}

export interface SearchTripsInput extends TripQueryContext {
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
}

export interface SearchReturnTripsInput extends TripQueryContext {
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
}