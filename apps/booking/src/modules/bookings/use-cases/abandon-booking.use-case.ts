import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource } from 'typeorm';
import { ErrorCode } from '@app/common';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { BookingSagaOrchestratorHelper } from '../helpers/booking-saga-orchestrator.helper';

@Injectable()
export class AbandonBookingUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly sagaOrchestrator: BookingSagaOrchestratorHelper,
    ) { }

    async execute(input: { booking_id: string; traveller_id: string; correlation_id?: string }) {
        const repo = this.dataSource.getRepository(Booking);
        const booking = await repo.findOne({
            where: { id: input.booking_id, travellerId: input.traveller_id },
        });

        if (!booking) {
            throw new RpcException({
                code: GrpcStatus.NOT_FOUND,
                message: JSON.stringify({ code: ErrorCode.BOOKING_NOT_FOUND, message: 'Booking not found.' }),
            });
        }

        if (booking.status === BookingStatus.ABANDONED) {
            return {
                booking_id: booking.id,
                status: booking.status,
                seats_released: true,
            };
        }

        if (booking.status === BookingStatus.CONFIRMED) {
            throw new RpcException({
                code: GrpcStatus.FAILED_PRECONDITION,
                message: JSON.stringify({
                    code: ErrorCode.VALIDATION_FAILED,
                    message: 'Confirmed bookings cannot be abandoned; use cancellation flow.',
                }),
            });
        }

        const { seatsReleased } = await this.sagaOrchestrator.compensateAndCancel(
            booking,
            'ABANDONED_BY_TRAVELLER',
            BookingStatus.ABANDONED,
        );

        const updated = await repo.findOne({ where: { id: booking.id } });

        return {
            booking_id: booking.id,
            status: updated?.status ?? BookingStatus.ABANDONED,
            seats_released: seatsReleased,
        };
    }
}