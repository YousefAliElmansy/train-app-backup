import { IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class StartCardSetupDto {
    @IsOptional()
    @IsString()
    @MaxLength(128)
    idempotencyKey?: string;
}

export class ConfirmSavedCardDto {
    @IsString()
    @IsNotEmpty()
    @MaxLength(255)
    setupIntentId!: string;
}

export class SavedCardParamsDto {
    @IsUUID()
    cardId!: string;
}