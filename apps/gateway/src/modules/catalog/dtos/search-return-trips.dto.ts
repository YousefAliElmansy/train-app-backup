import {
    IsUUID,
    IsString,
    IsOptional,
    IsInt,
    Min,
    Max,
    Matches,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';

export class SearchReturnTripsDto {
    @IsUUID()
    outboundTripId: string;

    @IsUUID()
    outboundOriginStationId: string;

    @IsUUID()
    outboundDestinationStationId: string;

    @IsString()
    @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'returnDate must be YYYY-MM-DD' })
    returnDate: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(4)
    passengers?: number = 1;

    @IsOptional()
    @IsString()
    coachClass?: string;

    @IsOptional()
    @Transform(({ value }) =>
        Array.isArray(value)
            ? value
            : typeof value === 'string'
                ? value.split(',').map((v) => v.trim())
                : undefined,
    )
    trainTypes?: string[];

    @IsOptional()
    @IsString()
    departureTimeFrom?: string;

    @IsOptional()
    @IsString()
    departureTimeTo?: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(0)
    maxPricePiasters?: number;

    @IsOptional()
    @IsString()
    sortBy?: string;
}