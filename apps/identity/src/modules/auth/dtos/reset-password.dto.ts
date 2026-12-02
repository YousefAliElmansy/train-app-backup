
export interface ResetPasswordDto {
    email: string;
    code: string;
    newPassword: string;
}

export interface ResetPasswordResponseDto {
    success: boolean;
}