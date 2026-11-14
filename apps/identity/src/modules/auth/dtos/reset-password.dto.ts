
export class ResetPasswordDto {
    email: string;
    code: string;
    newPassword: string;
}

export class ResetPasswordResponseDto {
    success: boolean;
}