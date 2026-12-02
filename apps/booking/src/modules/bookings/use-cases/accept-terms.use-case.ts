import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { ErrorCode } from '@app/common';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { BookingSagaStep, SagaStepStatus } from '../entities/booking-saga-step.entity';
import { BookingMapperHelper } from '../helpers/booking-mapper.helper';
import { BookingSagaOrchestratorHelper } from '../helpers/booking-saga-orchestrator.helper';

@Injectable()
export class AcceptTermsUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly mapper: BookingMapperHelper,
        private readonly sagaOrchestrator: BookingSagaOrchestratorHelper,
    ) { }

    private isDuplicatePassengerError(err: any): boolean {
        const raw = `${err?.details ?? ''} ${err?.message ?? ''}`;
        return (
            err?.code === GrpcStatus.ALREADY_EXISTS ||
            raw.includes(ErrorCode.PASSENGER_SEAT_OVERLAP) ||
            raw.includes('passenger_no_overlap') ||
            raw.includes('already has an active')
        );
    }

    async execute(input: {
        booking_id: string;
        traveller_id: string;
        terms_version?: string;
        ip_address?: string;
        user_agent?: string;
    }) {
        const repo = this.dataSource.getRepository(Booking);
        let booking = await repo.findOne({
            where: { id: input.booking_id, travellerId: input.traveller_id },
            relations: ['passengers', 'legs', 'legs.seats'],
        });

        if (!booking) {
            throw new RpcException({
                code: GrpcStatus.NOT_FOUND,
                message: JSON.stringify({ code: ErrorCode.BOOKING_NOT_FOUND, message: 'Booking not found.' }),
            });
        }

        const now = new Date();
        if ((booking.expiresAt && booking.expiresAt <= now) || booking.status === BookingStatus.EXPIRED) {
            throw new RpcException({
                code: GrpcStatus.FAILED_PRECONDITION,
                message: JSON.stringify({ code: ErrorCode.BOOKING_HOLD_EXPIRED, message: 'Booking hold has expired.' }),
            });
        }

        if (booking.status === BookingStatus.ABANDONED || booking.status === BookingStatus.CANCELLED) {
            throw new RpcException({
                code: GrpcStatus.FAILED_PRECONDITION,
                message: JSON.stringify({ code: ErrorCode.VALIDATION_FAILED, message: 'Booking is no longer active.' }),
            });
        }

        const payIdempotencyKey = `pay:${booking.id}`;

        await this.dataSource.transaction(async (em) => {
            if (!booking!.termsAcceptedAt) {
                booking!.termsAcceptedAt = now;
                booking!.termsVersion = input.terms_version || 'v1.0';
                booking!.termsIpAddress = input.ip_address || null;
                booking!.termsUserAgent = input.user_agent || null;
            }
            if (
                booking!.status === BookingStatus.DRAFT ||
                booking!.status === BookingStatus.PRICE_LOCKED ||
                booking!.status === BookingStatus.SEATS_HELD
            ) {
                booking!.status = BookingStatus.TERMS_ACCEPTED;
            }
            await em.save(Booking, booking!);

            const existingStep = await em.findOne(BookingSagaStep, {
                where: { bookingId: booking!.id, stepName: 'INITIATE_PAYMENT' },
            });
            if (!existingStep) {
                await em.save(
                    BookingSagaStep,
                    em.create(BookingSagaStep, {
                        id: uuidv4(),
                        bookingId: booking!.id,
                        stepName: 'INITIATE_PAYMENT',
                        idempotencyKey: payIdempotencyKey,
                        status: SagaStepStatus.PENDING,
                        attempts: 0,
                    }),
                );
            }
        });

        if (booking.status === BookingStatus.TERMS_ACCEPTED) {
            try {
                await this.sagaOrchestrator.executeInitiatePaymentStep(booking);
            } catch (err) {
                if (this.isDuplicatePassengerError(err)) {
                    await this.sagaOrchestrator.compensateAndCancel(
                        booking,
                        'PASSENGER_ALREADY_BOOKED_ON_TRIP',
                        BookingStatus.CANCELLED,
                    );
                    throw new RpcException({
                        code: GrpcStatus.ALREADY_EXISTS,
                        message: JSON.stringify({
                            code: ErrorCode.PASSENGER_SEAT_OVERLAP,
                            message: 'Passenger already has an active booking on this trip.',
                        }),
                    });
                }
                if (this.sagaOrchestrator.isNonRetriableError(err)) {
                    await this.sagaOrchestrator.compensateAndCancel(
                        booking,
                        'PAYMENT_INITIATION_FAILED',
                        BookingStatus.CANCELLED,
                    );
                }
                throw err;
            }
        }

        booking = (await repo.findOne({
            where: { id: input.booking_id, travellerId: input.traveller_id },
            relations: ['passengers', 'legs', 'legs.seats'],
        }))!;

        return this.mapper.toResponse(booking, now);
    }
}