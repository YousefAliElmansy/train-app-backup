import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { ClientGrpc, RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { firstValueFrom, timeout } from 'rxjs';
import { ErrorCode } from '@app/common';
import { CATALOG_CLIENT } from '../../../clients/booking-clients.module';
import { CreateDraftBookingLegInput } from '../use-cases/create-draft-booking.use-case';
import { TripSnapshot } from './booking-draft-persistence.helper';

@Injectable()
export class TripSnapshotHelper implements OnModuleInit {
    private catalogService: any;

    constructor(
        @Inject(CATALOG_CLIENT) private readonly catalogClient: ClientGrpc,
    ) { }

    onModuleInit() {
        this.catalogService = this.catalogClient.getService('CatalogService');
    }

    private fail(code: ErrorCode, grpc: GrpcStatus, message: string): never {
        throw new RpcException({ code: grpc, message: JSON.stringify({ code, message }) });
    }

    async fetchSnapshots(
        legs: CreateDraftBookingLegInput[],
        language: string,
        correlationId?: string,
    ): Promise<TripSnapshot[]> {
        return Promise.all(
            legs.map(async (leg) => {
                const details: any = await firstValueFrom(
                    this.catalogService
                        .GetTripDetails({
                            trip_id: leg.trip_id,
                            origin_station_id: leg.origin_station_id,
                            destination_station_id: leg.destination_station_id,
                            language,
                            correlation_id: correlationId ?? '',
                        })
                        .pipe(timeout(3000)),
                );

                if (details.status === 'cancelled' || details.status === 'closed') {
                    this.fail(ErrorCode.TRIP_CANCELLED, GrpcStatus.FAILED_PRECONDITION, 'Trip is cancelled.');
                }

                const originStop = (details.stops ?? []).find((s: any) => s.station_id === leg.origin_station_id);
                const destStop = (details.stops ?? []).find((s: any) => s.station_id === leg.destination_station_id);
                const coach = (details.coaches ?? []).find((c: any) => c.class_code === leg.class_code);

                if (!originStop || !destStop || !coach || coach.price_piasters <= 0) {
                    this.fail(
                        ErrorCode.VALIDATION_FAILED,
                        GrpcStatus.INVALID_ARGUMENT,
                        `Invalid station segment or coach class (${leg.class_code}) for trip ${leg.trip_id}.`,
                    );
                }

                return {
                    tripId: details.trip_id,
                    trainNumber: details.train_number,
                    trainType: details.train_type,
                    originStationId: leg.origin_station_id,
                    originStationName: originStop.station_name,
                    destinationStationId: leg.destination_station_id,
                    destinationStationName: destStop.station_name,
                    departureDate: details.service_date,
                    departureTime: originStop.departure_time || '',
                    arrivalTime: destStop.arrival_time || '',
                    classCode: leg.class_code,
                    className: coach.class_name,
                    unitPricePiasters: Number(coach.price_piasters),
                };
            }),
        );
    }
}