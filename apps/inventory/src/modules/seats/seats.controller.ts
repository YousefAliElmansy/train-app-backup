import { Controller } from '@nestjs/common';
import { Ctx, EventPattern, GrpcMethod, Payload, RmqContext } from '@nestjs/microservices';
import { SeatsService } from './seats.service';
import { TripPublishedProcessor } from './processors/trip-published.processor';

interface GetAvailabilityProtoRequest {
    items?: Array<{
        trip_id: string;
        origin_station_id: string;
        destination_station_id: string;
    }>;
}

@Controller()
export class SeatsController {
    constructor(
        private readonly seatsService: SeatsService,
        private readonly tripPublishedProcessor: TripPublishedProcessor,
    ) { }

    @GrpcMethod('InventoryService', 'GetAvailability')
    async getAvailability(data: GetAvailabilityProtoRequest) {
        const items = data.items ?? [];
        const results = await this.seatsService.getAvailability(
            items.map((item) => ({
                tripId: item.trip_id,
                originStationId: item.origin_station_id,
                destinationStationId: item.destination_station_id,
            })),
        );

        return {
            availability: results.map((r) => ({
                trip_id: r.tripId,
                class_code: r.classCode,
                free_seats: r.freeSeats,
            })),
        };


    }

    @EventPattern(['catalog.trip.published', 'catalog.schedule.published'])
    async handleTripPublished(@Payload() _data: unknown, @Ctx() context: RmqContext) {
        const channel = context.getChannelRef();
        const originalMsg = context.getMessage() as any;
        await this.tripPublishedProcessor.handleMessage(channel, originalMsg);
    }
}