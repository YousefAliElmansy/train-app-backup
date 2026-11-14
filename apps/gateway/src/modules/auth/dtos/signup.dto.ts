import { IsEmail, IsNotEmpty, MinLength, MaxLength, IsString } from 'class-validator';

export class SignUpDto {
  @IsNotEmpty()
  @IsString()
  @IsEmail()
  email!: string;

  @IsNotEmpty()
  @IsString()
  phone!: string;

  @IsNotEmpty()
  @IsString()
  first_name!: string;

  @IsNotEmpty()
  @IsString()
  last_name!: string;

  @IsNotEmpty()
  @IsString()
  nationalId!: string;

  @IsNotEmpty()
  @IsString()
  @MinLength(8, { context: { min: 8 } })
  @MaxLength(30, { context: { max: 30 } })
  password!: string;
}
