import { Type } from 'class-transformer';
import {
    ArrayMaxSize,
    ArrayMinSize,
    ArrayUnique,
    IsArray,
    IsNotEmpty,
    IsOptional,
    IsString,
    IsUUID,
    MaxLength,
    ValidateNested,
} from 'class-validator';

export class BookingLegInputDto {
    @IsUUID()
    tripId: string;

    @IsUUID()
    originStationId: string;

    @IsUUID()
    destinationStationId: string;

    @IsString()
    @IsNotEmpty()
    @MaxLength(32)
    classCode: string;
}

export class CreateDraftBookingDto {
    @IsArray()
    @ArrayMinSize(1)
    @ArrayMaxSize(4)
    @ArrayUnique()
    @IsUUID('4', { each: true })
    savedPassengerIds: string[];

    @IsArray()
    @ArrayMinSize(1)
    @ArrayMaxSize(2)
    @ValidateNested({ each: true })
    @Type(() => BookingLegInputDto)
    legs: BookingLegInputDto[];
}

export class BookingParamsDto {
    @IsUUID()
    bookingId: string;
}

export class AcceptTermsDto {
    @IsOptional()
    @IsString()
    @MaxLength(32)
    termsVersion?: string;
}