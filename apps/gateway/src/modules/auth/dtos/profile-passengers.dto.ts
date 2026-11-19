import { IsOptional, IsString, IsUUID } from 'class-validator';

export class CompleteProfileDto {
    @IsOptional()
    @IsString()
    firstName?: string;

    @IsOptional()
    @IsString()
    lastName?: string;

    @IsString()
    phone!: string;

    @IsString()
    nationalId!: string;
}

export class AddSavedPassengerDto {
    @IsString()
    firstName!: string;

    @IsString()
    lastName!: string;

    @IsString()
    nationalId!: string;
}

export class UpdateSavedPassengerDto {
    @IsOptional()
    @IsString()
    firstName?: string;

    @IsOptional()
    @IsString()
    lastName?: string;

    @IsOptional()
    @IsString()
    nationalId?: string;
}

export class PassengerIdParamDto {
    @IsUUID()
    passengerId!: string;
}