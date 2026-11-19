import { Observable } from 'rxjs';
import { Metadata } from '@grpc/grpc-js';
import {
    SignUpDto,
    VerifySignUpDto,
    SigninDto,
    ForgotPasswordDto,
    ResetPasswordDto,
    SignOutDto,
} from '../dtos';

export interface AuthResponse {
    id: string;
    email: string;
    accessToken: string;
    refreshToken: string;
}

export interface ProfileResponse {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    phone: string;
    maskedNationalId: string;
    isProfileCompleted: boolean;
    isBookable: boolean;
    status: string;
    role: string;
}

export interface SavedPassengerItem {
    id: string;
    firstName: string;
    lastName: string;
    maskedNationalId: string;
    isSelf: boolean;
    isLocked: boolean;
}

export interface SavedPassengersListResponse {
    items: SavedPassengerItem[];
    count: number;
    maxAllowed: number;
}

export interface IdentityGrpcService {
    signUp(
        data: SignUpDto,
        metadata?: Metadata,
    ): Observable<{ id: string; email: string; verificationRequired: boolean }>;
    verifySignUp(data: VerifySignUpDto, metadata?: Metadata): Observable<AuthResponse>;
    signin(data: SigninDto, metadata?: Metadata): Observable<AuthResponse>;
    forgotPassword(
        data: ForgotPasswordDto,
        metadata?: Metadata,
    ): Observable<{ accepted: boolean }>;
    resetPassword(
        data: ResetPasswordDto,
        metadata?: Metadata,
    ): Observable<{ success: boolean }>;
    signOut(data: SignOutDto, metadata?: Metadata): Observable<{ success: boolean }>;
    signOutAll(
        data: { userId: string },
        metadata?: Metadata,
    ): Observable<{ success: boolean }>;

    // AUTH-5: Profile & Bookability
    getProfile(data: { userId: string }, metadata?: Metadata): Observable<ProfileResponse>;
    completeProfile(
        data: {
            userId: string;
            firstName?: string;
            lastName?: string;
            phone: string;
            nationalId: string;
            correlationId?: string;
        },
        metadata?: Metadata,
    ): Observable<ProfileResponse>;

    // AUTH-6: Saved Passengers
    getSavedPassengers(
        data: { userId: string },
        metadata?: Metadata,
    ): Observable<SavedPassengersListResponse>;
    addSavedPassenger(
        data: {
            userId: string;
            firstName: string;
            lastName: string;
            nationalId: string;
        },
        metadata?: Metadata,
    ): Observable<SavedPassengerItem>;
    updateSavedPassenger(
        data: {
            userId: string;
            passengerId: string;
            firstName?: string;
            lastName?: string;
            nationalId?: string;
        },
        metadata?: Metadata,
    ): Observable<SavedPassengerItem>;
    deleteSavedPassenger(
        data: { userId: string; passengerId: string },
        metadata?: Metadata,
    ): Observable<{ success: boolean }>;
}