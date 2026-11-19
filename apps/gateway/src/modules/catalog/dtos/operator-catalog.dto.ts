import {
    IsInt,
    IsNotEmpty,
    IsOptional,
    IsString,
    IsUUID,
    Matches,
    Min,
    MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';

export class PublishTripDto {
    @IsUUID()
    @IsNotEmpty()
    scheduleId!: string;

    @IsString()
    @IsNotEmpty()
    @Matches(/^\d{4}-\d{2}-\d{2}$/, {
        message: 'serviceDate must be in YYYY-MM-DD format',
    })
    serviceDate!: string;

    @IsOptional()
    @IsString()
    reason?: string;
}

export class UpdateTripFareDto {
    @IsString()
    @IsNotEmpty()
    coachClassCode!: string;

    @Type(() => Number)
    @IsInt()
    @Min(1, { message: 'newPricePiasters must be a positive integer in piasters' })
    newPricePiasters!: number;

    @IsOptional()
    @IsString()
    reason?: string;
}

export class CancelTripDto {
    @IsString()
    @IsNotEmpty()
    @MinLength(3, { message: 'reason must be at least 3 characters long' })
    reason!: string;
}