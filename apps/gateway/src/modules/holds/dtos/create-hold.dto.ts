import { Type } from 'class-transformer';
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsNotEmpty,
    IsOptional,
    IsString,
    IsUUID,
    Matches,
    ValidateNested,
} from 'class-validator';

export class HoldPassengerDto {
    @IsString()
    @IsNotEmpty()
    @Matches(/^\d{14}$/, {
        message: 'nationalId must be a valid 14-digit Egyptian national ID',
        context: { example: '29901011234567' },
    })
    nationalId!: string;

    @IsOptional()
    @IsUUID()
    passengerId?: string;
}

export class HoldLegDto {
    @IsUUID()
    tripId!: string;

    @IsUUID()
    originStationId!: string;

    @IsUUID()
    destinationStationId!: string;

    @IsString()
    @IsNotEmpty()
    classCode!: string;
}

export class CreateHoldDto {
    @IsArray()
    @ArrayMinSize(1, { context: { min: 1, max: 4 } })
    @ArrayMaxSize(4, { context: { min: 1, max: 4 } })
    @ValidateNested({ each: true })
    @Type(() => HoldPassengerDto)
    passengers!: HoldPassengerDto[];

    @IsArray()
    @ArrayMinSize(1, { context: { min: 1, max: 2 } })
    @ArrayMaxSize(2, { context: { min: 1, max: 2 } })
    @ValidateNested({ each: true })
    @Type(() => HoldLegDto)
    legs!: HoldLegDto[];
}

export class HoldParamsDto {
    @IsUUID()
    holdId!: string;
}