import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { BookingPassenger } from '../entities/booking-passenger.entity';
import { PassengerCryptoHelper } from './passenger-crypto.helper';
import { BookingSagaStepHelper } from './booking-saga-step.helper';
import { BookingLegPersistenceHelper } from './booking-leg-persistence.helper';
import { BookingOutboxHelper } from './booking-outbox.helper';

export interface NormalizedPassenger {
    id: string;
    firstName: string;
    lastName: string;
    nationalId: string;
    maskedNationalId: string;
    isSelf: boolean;
}

export interface TripSnapshot {
    tripId: string;
    trainNumber: string;
    trainType: string;
    originStationId: string;
    originStationName: string;
    destinationStationId: string;
    destinationStationName: string;
    departureDate: string;
    departureTime: string;
    arrivalTime: string;
    classCode: string;
    className: string;
    unitPricePiasters: number;
}

@Injectable()
export class BookingDraftPersistenceHelper {
    constructor(
        private readonly passengerCrypto: PassengerCryptoHelper,
        private readonly sagaStepHelper: BookingSagaStepHelper,
        private readonly legPersistenceHelper: BookingLegPersistenceHelper,
        private readonly outboxHelper: BookingOutboxHelper,
    ) { }

    async persistInitialDraft(
        em: EntityManager,
        params: {
            bookingId: string;
            bookingRef: string;
            travellerId: string;
            idempotencyKey: string;
            passengers: NormalizedPassenger[];
            legsInput: unknown;
            language: string;
        },
    ): Promise<void> {
        await em.save(
            Booking,
            em.create(Booking, {
                id: params.bookingId,
                bookingReference: params.bookingRef,
                travellerId: params.travellerId,
                idempotencyKey: params.idempotencyKey,
                holdId: null,
                status: BookingStatus.DRAFT_INITIATED,
                currency: 'EGP',
            }),
        );

        const paxEntities = params.passengers.map((p, idx) => {
            const protectedId = this.passengerCrypto.protectNationalId(p.nationalId);
            return em.create(BookingPassenger, {
                id: uuidv4(),
                bookingId: params.bookingId,
                passengerIndex: idx,
                savedPassengerId: p.id,
                firstName: p.firstName,
                lastName: p.lastName,
                nationalIdEncrypted: protectedId.encrypted,
                nationalIdFp: protectedId.fingerprint,
                maskedNationalId: protectedId.masked,
                isSelf: p.isSelf,
            });
        });
        await em.save(BookingPassenger, paxEntities);

        await this.sagaStepHelper.ensurePendingStep(em, {
            bookingId: params.bookingId,
            stepName: 'LOCK_PRICE',
            idempotencyKey: `price:${params.bookingId}`,
            payload: { legs: params.legsInput, language: params.language },
        });
    }

    async persistPriceLocked(
        em: EntityManager,
        params: {
            bookingId: string;
            holdIdempotencyKey: string;
            legsInput: unknown;
            pricing: {
                currency: string;
                baseFarePiasters: number;
                bookingFeePiasters: number;
                totalPiasters: number;
            };
        },
    ): Promise<void> {
        await em.update(
            Booking,
            { id: params.bookingId },
            {
                status: BookingStatus.PRICE_LOCKED,
                currency: params.pricing.currency,
                baseFarePiasters: params.pricing.baseFarePiasters,
                bookingFeePiasters: params.pricing.bookingFeePiasters,
                totalPiasters: params.pricing.totalPiasters,
            },
        );

        await this.sagaStepHelper.markStepCompleted(em, params.bookingId, 'LOCK_PRICE');

        await this.sagaStepHelper.ensurePendingStep(em, {
            bookingId: params.bookingId,
            stepName: 'HOLD_SEATS',
            idempotencyKey: params.holdIdempotencyKey,
            payload: { legs: params.legsInput },
        });
    }

    async finalizeDraftWithHold(
        em: EntityManager,
        params: {
            bookingId: string;
            bookingRef: string;
            travellerId: string;
            totalPiasters: number;
            holdOutcome: any;
            tripSnapshots: TripSnapshot[];
            correlationId?: string;
        },
    ): Promise<Booking> {
        const expiresAt = new Date(params.holdOutcome.expires_at);

        await em.update(
            Booking,
            { id: params.bookingId },
            {
                holdId: params.holdOutcome.hold_id,
                expiresAt,
                status: BookingStatus.DRAFT,
            },
        );

        await this.legPersistenceHelper.persistLegsAndSeats(em, {
            bookingId: params.bookingId,
            tripSnapshots: params.tripSnapshots,
            holdLegs: params.holdOutcome.legs ?? [],
        });

        await this.sagaStepHelper.markStepCompleted(em, params.bookingId, 'HOLD_SEATS');

        await this.outboxHelper.enqueueEvent(em, {
            eventType: 'booking.draft.created',
            aggregateId: params.bookingId,
            correlationId: params.correlationId ?? uuidv4(),
            payload: {
                bookingId: params.bookingId,
                bookingReference: params.bookingRef,
                travellerId: params.travellerId,
                holdId: params.holdOutcome.hold_id,
                totalPiasters: params.totalPiasters,
                expiresAt: expiresAt.toISOString(),
            },
        });

        return (await em.findOne(Booking, {
            where: { id: params.bookingId },
            relations: ['passengers', 'legs', 'legs.seats'],
        }))!;
    }
}