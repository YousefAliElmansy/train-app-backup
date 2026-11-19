// import { Type } from 'class-transformer';
// import {
//     IsIn,
//     IsInt,
//     IsOptional,
//     IsString,
//     IsUUID,
//     Matches,
//     Max,
//     Min,
// } from 'class-validator';

// export class SearchTripsQueryDto {
//     @IsUUID('4', { message: 'FIELD_INVALID_UUID' })
//     originStationId: string;

//     @IsUUID('4', { message: 'FIELD_INVALID_UUID' })
//     destinationStationId: string;

//     @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'FIELD_INVALID_FORMAT' })
//     date: string;

//     @IsOptional()
//     @Type(() => Number)
//     @IsInt({ message: 'FIELD_INVALID_TYPE' })
//     @Min(1, { message: 'FIELD_OUT_OF_RANGE' })
//     @Max(4, { message: 'FIELD_OUT_OF_RANGE' })
//     passengers?: number = 1;

//     @IsOptional()
//     @IsString()
//     coachClass?: string;

//     @IsOptional()
//     @IsString()
//     trainType?: string;

//     @IsOptional()
//     @IsIn(['departure_asc', 'price_asc', 'duration_asc'], {
//         message: 'FIELD_INVALID_CHOICE',
//     })
//     sortBy?: string = 'departure_asc';
// }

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

export class SearchTripsQueryDto {
    @IsUUID()
    originStationId: string;

    @IsUUID()
    destinationStationId: string;

    @IsString()
    @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
    date: string;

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
    @IsString()
    trainType?: string;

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
    trainNumber?: string;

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
    returnDate?: string;

    @IsOptional()
    @IsString()
    sortBy?: string;
}