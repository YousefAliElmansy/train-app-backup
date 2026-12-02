import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource, EntityManager } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { ErrorCode, FieldErrorCode } from '@app/common';

import { SegmentValidator } from '../../seats/validators/segment.validator';
import {
    InsufficientSeatsError,
    SeatAllocatorService,
} from '../../seats/services/seat-allocator.service';
import { InvHold } from '../entities/inv-hold.entity';
import { HoldsRepository } from '../repositories/holds.repository';
import { NationalIdCryptoHelper, ProtectedPassengerId } from '../helpers/national-id-crypto.helper';
import { HoldWindowPolicy } from '../policies/hold-window.policy';
import { HoldOutboxHelper } from '../helpers/hold-outbox.helper';
import { HoldMapperHelper } from '../helpers/hold-mapper.helper';
import {
    CreateHoldInput,
    CreateHoldOutput,
    HeldLegResult,
    HoldLegInput,
} from '../types/hold.types';

const MAX_CONTENTION_RETRIES = 5;

@Injectable()
export class CreateHoldUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly holdsRepo: HoldsRepository,
        private readonly segmentValidator: SegmentValidator,
        private readonly seatAllocator: SeatAllocatorService,
        private readonly idCrypto: NationalIdCryptoHelper,
        private readonly windowPolicy: HoldWindowPolicy,
        private readonly outboxHelper: HoldOutboxHelper,
        private readonly mapper: HoldMapperHelper,
    ) { }

    private fail(code: ErrorCode, grpc: GrpcStatus, details?: Record<string, unknown>): never {
        throw new RpcException({ code: grpc, message: JSON.stringify({ code, ...details }) });
    }

    private isPassengerOverlapError(err: any): boolean {
        const msg = String(err?.message ?? err?.driverError?.message ?? '');
        const constraint = err?.constraint ?? err?.driverError?.constraint ?? '';
        return (
            (err?.code === '23P01' || err?.driverError?.code === '23P01') &&
            (constraint === 'passenger_no_overlap' || msg.includes('passenger_no_overlap'))
        );
    }

    private validateRequest(input: CreateHoldInput): void {
        if (!input.travellerId || !input.idempotencyKey) {
            this.fail(ErrorCode.VALIDATION_FAILED, GrpcStatus.INVALID_ARGUMENT);
        }
        const n = input.passengers?.length ?? 0;
        if (n < 1 || n > 4) {
            this.fail(ErrorCode.INVALID_PASSENGER_COUNT, GrpcStatus.INVALID_ARGUMENT, { passengerCount: n });
        }
        const legCount = input.legs?.length ?? 0;
        if (legCount < 1 || legCount > 2) {
            this.fail(ErrorCode.VALIDATION_FAILED, GrpcStatus.INVALID_ARGUMENT, { legCount });
        }
        const hasManualSeat =
            input.passengers.some((p) => p.seatNo !== undefined || p.coachNo !== undefined) ||
            input.legs.some((l) => l.seatNo !== undefined || l.coachNo !== undefined);
        if (hasManualSeat) {
            this.fail(ErrorCode.VALIDATION_FAILED, GrpcStatus.INVALID_ARGUMENT, {
                fieldError: FieldErrorCode.FIELD_NOT_ALLOWED,
                reason: 'MANUAL_SEAT_SELECTION_FORBIDDEN_BR25',
            });
        }
    }

    async execute(input: CreateHoldInput): Promise<CreateHoldOutput> {
        this.validateRequest(input);

        try {
            return await this.dataSource.transaction(async (em) => {
                const serverNow = new Date();
                const existing = await this.holdsRepo.findHoldByIdempotencyKey(em, input.idempotencyKey);
                if (existing) {
                    return this.mapper.toCreateHoldOutput(existing, serverNow);
                }

                const tripMap = await this.holdsRepo.findTripsWithStopsBatch(
                    em,
                    input.legs.map((l) => l.tripId),
                );

                const resolvedLegs = input.legs.map((leg) => {
                    const meta = tripMap.get(leg.tripId);
                    if (!meta) this.fail(ErrorCode.TRIP_NOT_FOUND, GrpcStatus.NOT_FOUND, { tripId: leg.tripId });
                    if (meta.status === 'closed') this.fail(ErrorCode.TRIP_CANCELLED, GrpcStatus.FAILED_PRECONDITION, { tripId: leg.tripId });
                    if (meta.status !== 'on_sale') this.fail(ErrorCode.TRIP_NOT_ON_SALE, GrpcStatus.FAILED_PRECONDITION, { tripId: leg.tripId });

                    const bounds = this.segmentValidator.resolveAndValidate(
                        leg.tripId,
                        meta.stops,
                        leg.originStationId,
                        leg.destinationStationId,
                    );
                    if (this.windowPolicy.isSalesClosed(serverNow, bounds.originDepartsAt)) {
                        this.fail(ErrorCode.SALES_CLOSED, GrpcStatus.FAILED_PRECONDITION, { tripId: leg.tripId });
                    }
                    return { ...leg, ...bounds };
                });

                const expiresAt = this.windowPolicy.computeInitialExpiresAt(
                    serverNow,
                    resolvedLegs.map((l) => l.originDepartsAt),
                );

                const superseded = await this.holdsRepo.supersedeActiveHoldsForTraveller(em, input.travellerId);
                const protectedPassengers = await this.validateAndProtectPassengers(em, input, resolvedLegs);

                const holdId = uuidv4();
                await em.getRepository(InvHold).save(
                    em.getRepository(InvHold).create({
                        id: holdId,
                        traveller_id: input.travellerId,
                        idempotency_key: input.idempotencyKey,
                        status: 'active',
                        expires_at: expiresAt,
                        extended_once: false,
                        release_reason: null,
                    }),
                );

                const legResults: HeldLegResult[] = [];
                for (const leg of resolvedLegs) {
                    legResults.push(await this.allocateLegWithRetry(em, holdId, leg, protectedPassengers));
                }

                await this.outboxHelper.emitHoldsReleasedBatch(
                    em,
                    superseded.map((s) => ({
                        holdId: s.holdId,
                        travellerId: input.travellerId,
                        tripIds: s.tripIds,
                        reason: 'SUPERSEDED_BY_NEW_HOLD',
                    })),
                    input.correlationId,
                );
                await this.outboxHelper.emitHoldCreated(em, {
                    holdId,
                    travellerId: input.travellerId,
                    tripIds: resolvedLegs.map((l) => l.tripId),
                    expiresAt,
                    correlationId: input.correlationId,
                });

                return {
                    holdId,
                    status: 'active',
                    serverNow: serverNow.toISOString(),
                    expiresAt: expiresAt.toISOString(),
                    legs: legResults,
                };
            });
        } catch (err) {
            if (this.isPassengerOverlapError(err)) {
                this.fail(ErrorCode.PASSENGER_SEAT_OVERLAP, GrpcStatus.ALREADY_EXISTS, {
                    message: 'Passenger already has an active or overlapping booking on this trip.',
                });
            }
            throw err;
        }
    }

    private async validateAndProtectPassengers(
        em: EntityManager,
        input: CreateHoldInput,
        legs: Array<{ tripId: string; fromSeq: number; toSeq: number }>,
    ): Promise<ProtectedPassengerId[]> {
        const protectedList = input.passengers.map((p) => this.idCrypto.protect(p.nationalId));
        const seen = new Set<string>();
        for (const p of protectedList) {
            const hex = p.fingerprint.toString('hex');
            if (seen.has(hex)) {
                this.fail(ErrorCode.DUPLICATE_PASSENGER, GrpcStatus.INVALID_ARGUMENT, { passengerMasked: p.masked });
            }
            seen.add(hex);
        }

        const fps = protectedList.map((p) => p.fingerprint);
        for (const leg of legs) {
            const dup = await this.holdsRepo.findDuplicatePassengerOnSegment(em, leg.tripId, leg.fromSeq, leg.toSeq, fps);
            if (dup) {
                this.fail(ErrorCode.PASSENGER_SEAT_OVERLAP, GrpcStatus.ALREADY_EXISTS, {
                    tripId: leg.tripId,
                    passengerMasked: dup.passenger_masked,
                    message: 'Passenger already has an active booking on this trip.',
                });
            }
        }
        return protectedList;
    }

    private async allocateLegWithRetry(
        em: EntityManager,
        holdId: string,
        leg: HoldLegInput & { fromSeq: number; toSeq: number },
        passengers: ProtectedPassengerId[],
    ): Promise<HeldLegResult> {
        const excludedSeatIds = new Set<string>();

        for (let attempt = 1; attempt <= MAX_CONTENTION_RETRIES; attempt++) {
            const freeSeats = await this.holdsRepo.findFreeSeatsForSegment(em, leg.tripId, leg.classCode, leg.fromSeq, leg.toSeq);
            let allocation;
            try {
                allocation = this.seatAllocator.allocate(freeSeats, { passengerCount: passengers.length, excludedSeatIds });
            } catch (err) {
                if (err instanceof InsufficientSeatsError) {
                    this.fail(ErrorCode.NOT_ENOUGH_SEATS, GrpcStatus.FAILED_PRECONDITION, {
                        tripId: leg.tripId,
                        classCode: leg.classCode,
                    });
                }
                throw err;
            }

            const sp = `sp_hold_${attempt}`;
            await em.query(`SAVEPOINT ${sp}`);
            try {
                await this.holdsRepo.bulkInsertHeldOccupations(
                    em,
                    allocation.allocatedSeats.map((seat, idx) => ({
                        id: uuidv4(),
                        tripId: leg.tripId,
                        seatId: seat.id,
                        fromSeq: leg.fromSeq,
                        toSeq: leg.toSeq,
                        holdId,
                        passengerFp: passengers[idx].fingerprint,
                        passengerMasked: passengers[idx].masked,
                    })),
                );
                await em.query(`RELEASE SAVEPOINT ${sp}`);
                return {
                    tripId: leg.tripId,
                    originStationId: leg.originStationId,
                    destinationStationId: leg.destinationStationId,
                    fromSeq: leg.fromSeq,
                    toSeq: leg.toSeq,
                    tier: allocation.tier,
                    splitNotice: allocation.splitNotice,
                    seats: allocation.allocatedSeats.map((s, idx) => ({
                        passengerIndex: idx,
                        passengerMasked: passengers[idx].masked,
                        seatId: s.id,
                        coachNo: s.coachNo,
                        seatNo: s.seatNo,
                        classCode: s.classCode,
                    })),
                };
            } catch (err: any) {
                await em.query(`ROLLBACK TO SAVEPOINT ${sp}`);
                if (this.isPassengerOverlapError(err)) {
                    this.fail(ErrorCode.PASSENGER_SEAT_OVERLAP, GrpcStatus.ALREADY_EXISTS, {
                        tripId: leg.tripId,
                        message: 'Passenger already has an active or overlapping booking on this trip.',
                    });
                }
                if (err?.code === '23P01' && attempt < MAX_CONTENTION_RETRIES) {
                    allocation.allocatedSeats.forEach((s) => excludedSeatIds.add(s.id));
                    continue;
                }
                throw err;
            }
        }

        this.fail(ErrorCode.SEATS_UNAVAILABLE, GrpcStatus.FAILED_PRECONDITION, { tripId: leg.tripId, classCode: leg.classCode });
    }
}