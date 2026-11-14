import { IsEmail, IsNotEmpty, IsString, Length } from 'class-validator';

export class VerifySignUpDto {
    @IsNotEmpty()
    @IsString()
    @IsEmail()
    email!: string;

    @IsNotEmpty()
    @IsString()
    @Length(6, 6)
    code!: string;
}