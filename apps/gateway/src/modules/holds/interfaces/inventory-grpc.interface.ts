import { Metadata } from '@grpc/grpc-js';
import { Observable } from 'rxjs';

export interface InventoryGrpcService {
    createHold(
        data: {
            traveller_id: string;
            idempotency_key: string;
            legs: Array<{
                trip_id: string;
                origin_station_id: string;
                destination_station_id: string;
                class_code: string;
            }>;
            passengers: Array<{
                national_id: string;
                passenger_id?: string;
            }>;
        },
        metadata?: Metadata,
    ): Observable<any>;

    extendHold(
        data: {
            hold_id: string;
            traveller_id: string;
        },
        metadata?: Metadata,
    ): Observable<any>;

    releaseHold(
        data: {
            hold_id: string;
            traveller_id: string;
            reason?: string;
        },
        metadata?: Metadata,
    ): Observable<any>;
}