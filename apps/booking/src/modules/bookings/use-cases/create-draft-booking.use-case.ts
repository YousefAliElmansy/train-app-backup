import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ClientGrpc, RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource, In } from 'typeorm';
import { firstValueFrom, timeout } from 'rxjs';
import { randomBytes } from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { ErrorCode } from '@app/common';

import {
    IDENTITY_CLIENT,
    INVENTORY_CLIENT,
} from '../../../clients/booking-clients.module';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { BookingSagaStep, SagaStepStatus } from '../entities/booking-saga-step.entity';
import { BookingMapperHelper } from '../helpers/booking-mapper.helper';
import {
    BookingDraftPersistenceHelper,
    NormalizedPassenger,
    TripSnapshot,
} from '../helpers/booking-draft-persistence.helper';
import { BookingSagaStepHelper } from '../helpers/booking-saga-step.helper';
import { TripSnapshotHelper } from '../helpers/trip-snapshot.helper';
import { FeeCalculatorUtil } from '../../../common/utils/fee-calculator.util';

export interface CreateDraftBookingLegInput {
    trip_id: string;
    origin_station_id: string;
    destination_station_id: string;
    class_code: string;
}

export interface CreateDraftBookingInput {
    traveller_id: string;
    idempotency_key: string;
    saved_passenger_ids: string[];
    legs: CreateDraftBookingLegInput[];
    language?: string;
    correlation_id?: string;
}

const ACTIVE_BOOKING_STATUSES: BookingStatus[] = [
    BookingStatus.DRAFT,
    BookingStatus.PRICE_LOCKED,
    BookingStatus.TERMS_ACCEPTED,
    BookingStatus.AWAITING_PAYMENT,
    BookingStatus.CONFIRMED,
];

@Injectable()
export class CreateDraftBookingUseCase implements OnModuleInit {
    private readonly logger = new Logger(CreateDraftBookingUseCase.name);
    private identityService: any;
    private inventoryService: any;

    constructor(
        private readonly dataSource: DataSource,
        @Inject(IDENTITY_CLIENT) private readonly identityClient: ClientGrpc,
        @Inject(INVENTORY_CLIENT) private readonly inventoryClient: ClientGrpc,
        private readonly draftPersistence: BookingDraftPersistenceHelper,
        private readonly sagaStepHelper: BookingSagaStepHelper,
        private readonly tripSnapshotHelper: TripSnapshotHelper,
        private readonly mapper: BookingMapperHelper,
    ) { }

    onModuleInit() {
        this.identityService = this.identityClient.getService('IdentityService');
        this.inventoryService = this.inventoryClient.getService('InventoryService');
    }

    private fail(code: ErrorCode, grpc: GrpcStatus, message: string): never {
        throw new RpcException({ code: grpc, message: JSON.stringify({ code, message }) });
    }

    private isDuplicatePassengerBookingError(err: any): boolean {
        const raw = `${err?.details ?? ''} ${err?.message ?? ''}`;
        return (
            err?.code === GrpcStatus.ALREADY_EXISTS ||
            raw.includes(ErrorCode.PASSENGER_SEAT_OVERLAP) ||
            raw.includes('passenger_no_overlap') ||
            raw.includes('already has an active')
        );
    }

    private rethrowUpstreamGrpcError(err: any): never {
        if (err instanceof RpcException) throw err;
        if (this.isDuplicatePassengerBookingError(err)) {
            this.fail(
                ErrorCode.PASSENGER_SEAT_OVERLAP,
                GrpcStatus.ALREADY_EXISTS,
                'Passenger already has an active booking on this trip.',
            );
        }
        if (typeof err?.code === 'number' && err.code !== GrpcStatus.UNKNOWN) {
            throw new RpcException({
                code: err.code,
                message: err.details || err.message || 'Upstream service error',
            });
        }
        throw err;
    }

    private validateInput(input: CreateDraftBookingInput): void {
        if (!input.traveller_id || !input.idempotency_key) {
            this.fail(ErrorCode.VALIDATION_FAILED, GrpcStatus.INVALID_ARGUMENT, 'Missing traveller or idempotency key.');
        }
        const paxCount = input.saved_passenger_ids?.length ?? 0;
        if (paxCount < 1 || paxCount > 4) {
            this.fail(ErrorCode.INVALID_PASSENGER_COUNT, GrpcStatus.INVALID_ARGUMENT, 'Passenger count must be 1..4.');
        }
        const legCount = input.legs?.length ?? 0;
        if (legCount < 1 || legCount > 2) {
            this.fail(ErrorCode.VALIDATION_FAILED, GrpcStatus.INVALID_ARGUMENT, 'Booking must have 1 or 2 legs.');
        }
    }

    private async assertNoDuplicatePassengerOnTrips(
        passengers: NormalizedPassenger[],
        legs: CreateDraftBookingLegInput[],
        now: Date,
    ): Promise<void> {
        const tripIds = Array.from(new Set(legs.map((l) => l.trip_id)));
        const savedIds = new Set(passengers.map((p) => p.id).filter(Boolean));

        const activeBookings = await this.dataSource.getRepository(Booking).find({
            where: {
                status: In(ACTIVE_BOOKING_STATUSES),
            },
            relations: ['passengers', 'legs'],
        });

        for (const existingBooking of activeBookings) {
            if (
                existingBooking.expiresAt &&
                existingBooking.expiresAt <= now &&
                existingBooking.status !== BookingStatus.CONFIRMED
            ) {
                continue;
            }

            const sharesTrip = (existingBooking.legs ?? []).some((leg) => tripIds.includes(leg.tripId));
            if (!sharesTrip) continue;

            const hasSamePassenger = (existingBooking.passengers ?? []).some(
                (p) => Boolean(p.savedPassengerId && savedIds.has(p.savedPassengerId)),
            );

            if (hasSamePassenger) {
                this.fail(
                    ErrorCode.PASSENGER_SEAT_OVERLAP,
                    GrpcStatus.ALREADY_EXISTS,
                    'Passenger already has an active booking on this trip.',
                );
            }
        }
    }

    private async resolvePassengers(travellerId: string, passengerIds: string[]): Promise<NormalizedPassenger[]> {
        try {
            const res: any = await firstValueFrom(
                this.identityService
                    .ResolvePassengersForBooking({ userId: travellerId, passengerIds })
                    .pipe(timeout(3000)),
            );
            return (res?.passengers ?? []).map((p: any) => ({
                id: p.id,
                firstName: p.firstName ?? p.first_name ?? '',
                lastName: p.lastName ?? p.last_name ?? '',
                nationalId: p.nationalId ?? p.national_id ?? '',
                maskedNationalId: p.maskedNationalId ?? p.masked_national_id ?? '',
                isSelf: Boolean(p.isSelf ?? p.is_self),
            }));
        } catch (err) {
            this.rethrowUpstreamGrpcError(err);
        }
    }

    private async createSeatHold(
        travellerId: string,
        holdIdempotencyKey: string,
        legs: CreateDraftBookingLegInput[],
        passengers: NormalizedPassenger[],
    ): Promise<any> {
        return firstValueFrom(
            this.inventoryService
                .CreateHold({
                    traveller_id: travellerId,
                    idempotency_key: holdIdempotencyKey,
                    legs,
                    passengers: passengers.map((p) => ({ national_id: p.nationalId, passenger_id: p.id })),
                })
                .pipe(timeout(4000)),
        );
    }

    private async compensateHold(holdId: string, travellerId: string): Promise<void> {
        try {
            await firstValueFrom(
                this.inventoryService
                    .ReleaseHold({ hold_id: holdId, traveller_id: travellerId, reason: 'BOOKING_DRAFT_PERSIST_FAILED' })
                    .pipe(timeout(2000)),
            );
        } catch (compErr) {
            this.logger.error(`Compensation ReleaseHold failed for ${holdId}: ${(compErr as Error).message}`);
        }
    }

    private async markSagaStepFailed(bookingId: string, stepName: string, err: unknown): Promise<void> {
        await this.dataSource.getRepository(BookingSagaStep).update(
            { bookingId, stepName },
            {
                status: SagaStepStatus.FAILED,
                attempts: () => 'attempts + 1',
                lastError: (err as Error).message,
            },
        );
    }

    async execute(input: CreateDraftBookingInput) {
        this.validateInput(input);

        const existing = await this.dataSource.getRepository(Booking).findOne({
            where: { idempotencyKey: input.idempotency_key },
            relations: ['passengers', 'legs', 'legs.seats'],
        });
        if (existing) {
            if (existing.travellerId !== input.traveller_id) {
                this.fail(ErrorCode.VALIDATION_FAILED, GrpcStatus.PERMISSION_DENIED, 'Idempotency key conflict.');
            }
            return this.mapper.toResponse(existing, new Date());
        }

        const passengers = await this.resolvePassengers(input.traveller_id, input.saved_passenger_ids);
        await this.assertNoDuplicatePassengerOnTrips(passengers, input.legs, new Date());

        const bookingId = uuidv4();
        const bookingRef = `ENR-${randomBytes(4).toString('hex').toUpperCase()}`;
        const language = input.language || 'ar';

        await this.dataSource.transaction((em) =>
            this.draftPersistence.persistInitialDraft(em, {
                bookingId,
                bookingRef,
                travellerId: input.traveller_id,
                idempotencyKey: input.idempotency_key,
                passengers,
                legsInput: input.legs,
                language,
            }),
        );

        let tripSnapshots: TripSnapshot[];
        try {
            tripSnapshots = await this.tripSnapshotHelper.fetchSnapshots(
                input.legs,
                language,
                input.correlation_id,
            );
        } catch (err) {
            await this.markSagaStepFailed(bookingId, 'LOCK_PRICE', err);
            this.rethrowUpstreamGrpcError(err);
        }

        const pricing = FeeCalculatorUtil.calculate(
            tripSnapshots.map((t) => t.unitPricePiasters),
            passengers.length,
        );
        const holdIdempotencyKey = `hold:${bookingId}`;

        await this.dataSource.transaction((em) =>
            this.draftPersistence.persistPriceLocked(em, {
                bookingId,
                holdIdempotencyKey,
                legsInput: input.legs,
                pricing,
            }),
        );

        let holdOutcome: any;
        try {
            holdOutcome = await this.createSeatHold(input.traveller_id, holdIdempotencyKey, input.legs, passengers);
        } catch (err) {
            const isDup = this.isDuplicatePassengerBookingError(err);
            await this.markSagaStepFailed(bookingId, 'HOLD_SEATS', err);
            if (isDup) {
                await this.dataSource.getRepository(Booking).update(
                    { id: bookingId },
                    { status: BookingStatus.CANCELLED },
                );
            }
            this.rethrowUpstreamGrpcError(err);
        }

        try {
            const savedBooking = await this.dataSource.transaction((em) =>
                this.draftPersistence.finalizeDraftWithHold(em, {
                    bookingId,
                    bookingRef,
                    travellerId: input.traveller_id,
                    totalPiasters: pricing.totalPiasters,
                    holdOutcome,
                    tripSnapshots,
                    correlationId: input.correlation_id,
                }),
            );
            return this.mapper.toResponse(savedBooking, new Date());
        } catch (dbErr) {
            this.logger.error(
                `Failed finalizing draft ${bookingId} after hold ${holdOutcome.hold_id}; compensating: ${(dbErr as Error).message}`,
            );
            await this.compensateHold(holdOutcome.hold_id, input.traveller_id);
            throw dbErr;
        }
    }
}