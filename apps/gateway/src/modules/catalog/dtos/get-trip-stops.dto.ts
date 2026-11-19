import { IsUUID } from 'class-validator';

export class GetTripStopsDto {
    @IsUUID()
    originStationId: string;

    @IsUUID()
    destinationStationId: string;
}