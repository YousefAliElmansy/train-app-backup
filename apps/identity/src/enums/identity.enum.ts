export enum UserRole {
    TRAVELLER = 'traveller',
    OPERATOR = 'operator',
    CONDUCTOR = 'conductor',
}

export enum UserStatus {
    PENDING = 'pending',
    ACTIVE = 'active',
    SUSPENDED = 'suspended',
}

export enum UserLocale {
    AR = 'ar',
    EN = 'en',
}

export enum VerificationChannel {
    EMAIL = 'email',
}

export enum VerificationPurpose {
    SIGNUP = 'signup',
    PASSWORD_RESET = 'password_reset',
    CHANGE_CONTACT = 'change_contact',
}