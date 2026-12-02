export interface SignUpDto {
    email: string;
    phone: string;
    first_name: string;
    last_name: string;
    nationalId: string;
    password: string;
}

export interface SignUpResponseDto {
    id: string;
    email: string;
    verificationRequired: boolean;
}