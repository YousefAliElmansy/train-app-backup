import { IsEmail, IsNotEmpty, IsString, Length, MaxLength, MinLength } from 'class-validator';

export class ResetPasswordDto {
    @IsNotEmpty()
    @IsString()
    @IsEmail()
    email!: string;

    @IsNotEmpty()
    @IsString()
    @Length(6, 6)
    code!: string;

    @IsNotEmpty()
    @IsString()
    @MinLength(8, { context: { min: 8 } })
    @MaxLength(30, { context: { max: 30 } })
    newPassword!: string;
}