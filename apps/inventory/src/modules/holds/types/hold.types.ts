import { SeatingTier, SplitNotice } from '../../seats/services/seat-allocator.service';

export interface HoldPassengerInput {
    nationalId: string;
    seatNo?: unknown;
    coachNo?: unknown;
}

export interface HoldLegInput {
    tripId: string;
    originStationId: string;
    destinationStationId: string;
    classCode: string;
    seatNo?: unknown;
    coachNo?: unknown;
}

export interface CreateHoldInput {
    travellerId: string;
    idempotencyKey: string;
    passengers: HoldPassengerInput[];
    legs: HoldLegInput[];
    correlationId?: string;
}

export interface HeldSeatDetail {
    passengerIndex: number;
    passengerMasked: string;
    seatId: string;
    coachNo: number;
    seatNo: string;
    classCode: string;
}

export interface HeldLegResult {
    tripId: string;
    originStationId: string;
    destinationStationId: string;
    fromSeq: number;
    toSeq: number;
    tier: SeatingTier;
    splitNotice: SplitNotice | null;
    seats: HeldSeatDetail[];
}

export interface CreateHoldOutput {
    holdId: string;
    status: string;
    serverNow: string;
    expiresAt: string;
    legs: HeldLegResult[];
}

export interface ExtendHoldInput {
    holdId: string;
    travellerId?: string;
}

export interface ExtendHoldOutput {
    holdId: string;
    status: string;
    extended: boolean;
    serverNow: string;
    expiresAt: string;
}

export interface ReleaseHoldInput {
    holdId: string;
    travellerId?: string;
    reason?: string;
    correlationId?: string;
}

export interface ReleaseHoldOutput {
    holdId: string;
    status: string;
    released: boolean;
}