import { IsOptional, IsString, MaxLength } from 'class-validator';

export class GetStationsQueryDto {
    @IsOptional()
    @IsString()
    @MaxLength(100)
    q?: string;
}