import { Injectable } from '@nestjs/common';
import {
    AvailabilitySegmentRequest,
    ClassAvailabilityCount,
    GetAvailabilityUseCase,
} from './use-cases/get-availability.use-case';
import {
    SyncTripPublicationUseCase,
    TripPublishedPayload,
} from './use-cases/sync-trip-publication.use-case';

@Injectable()
export class SeatsService {
    constructor(
        private readonly getAvailabilityUseCase: GetAvailabilityUseCase,
        private readonly syncTripPublicationUseCase: SyncTripPublicationUseCase,
    ) { }

    async getAvailability(
        requests: AvailabilitySegmentRequest[],
    ): Promise<ClassAvailabilityCount[]> {
        return this.getAvailabilityUseCase.execute(requests);
    }

    async syncTripPublication(payload: TripPublishedPayload): Promise<void> {
        return this.syncTripPublicationUseCase.execute(payload);
    }
}