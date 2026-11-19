import { IsOptional, IsUUID } from 'class-validator';

export class GetTripDetailsParamsDto {
    @IsUUID('4', { message: 'FIELD_INVALID_UUID' })
    tripId: string;
}

export class GetTripDetailsQueryDto {
    @IsOptional()
    @IsUUID('4', { message: 'FIELD_INVALID_UUID' })
    originStationId?: string;

    @IsOptional()
    @IsUUID('4', { message: 'FIELD_INVALID_UUID' })
    destinationStationId?: string;
}