import { IsEmail, IsNotEmpty, MinLength, MaxLength, IsString } from 'class-validator';

export class SignUpDto {
  @IsNotEmpty()
  @IsString()
  @IsEmail()
  @MaxLength(255)
  email!: string;

  @IsNotEmpty()
  @IsString()
  @MaxLength(20)
  phone!: string;

  @IsNotEmpty()
  @IsString()
  @MaxLength(50)
  first_name!: string;

  @IsNotEmpty()
  @IsString()
  @MaxLength(50)
  last_name!: string;

  @IsNotEmpty()
  @IsString()
  @MaxLength(20)
  nationalId!: string;

  @IsNotEmpty()
  @IsString()
  @MinLength(8, { context: { min: 8 } })
  @MaxLength(30, { context: { max: 30 } })
  password!: string;
}