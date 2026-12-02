import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode } from '@app/common';
import { Booking } from '../entities/booking.entity';
import { Ticket } from '../entities/ticket.entity';

@Injectable()
export class GetBookingTicketsUseCase {
    constructor(
        @InjectRepository(Booking)
        private readonly bookingRepo: Repository<Booking>,
        @InjectRepository(Ticket)
        private readonly ticketRepo: Repository<Ticket>,
    ) { }

    private fail(code: ErrorCode, grpc: GrpcStatus, details?: Record<string, unknown>): never {
        throw new RpcException({ code: grpc, message: JSON.stringify({ code, ...details }) });
    }

    async execute(input: { booking_id: string; traveller_id: string }) {
        const booking = await this.bookingRepo.findOne({ where: { id: input.booking_id } });
        if (!booking) {
            this.fail(ErrorCode.BOOKING_NOT_FOUND, GrpcStatus.NOT_FOUND, {
                bookingId: input.booking_id,
                message: 'Booking not found',
            });
        }

        if (booking.travellerId !== input.traveller_id) {
            this.fail(ErrorCode.FORBIDDEN, GrpcStatus.PERMISSION_DENIED, {
                bookingId: input.booking_id,
                message: 'Booking does not belong to this traveller',
            });
        }

        const tickets = await this.ticketRepo.find({
            where: { bookingId: input.booking_id },
            order: { legIndex: 'ASC', passengerIndex: 'ASC' },
        });

        return {
            tickets: tickets.map((t) => this.mapTicket(t)),
        };
    }

    public mapTicket(t: Ticket) {
        return {
            id: t.id,
            ticket_number: t.ticketNumber,
            booking_id: t.bookingId,
            booking_reference: t.bookingReference,
            traveller_id: t.travellerId,
            status: t.status,
            passenger_index: t.passengerIndex,
            passenger_first_name: t.passengerFirstName,
            passenger_last_name: t.passengerLastName,
            masked_national_id: t.maskedNationalId,
            leg_index: t.legIndex,
            trip_id: t.tripId,
            train_number: t.trainNumber,
            train_type: t.trainType,
            origin_station_id: t.originStationId,
            origin_station_name: t.originStationName,
            destination_station_id: t.destinationStationId,
            destination_station_name: t.destinationStationName,
            departure_date: t.departureDate,
            departure_time: t.departureTime,
            arrival_time: t.arrivalTime,
            class_code: t.classCode,
            class_name: t.className,
            fare_piasters: t.farePiasters,
            coach_number: t.coachNumber ?? 0,
            seat_number: t.seatNumber ?? '',
            qr_payload: {
                ticket_number: t.qrPayload.ticketNumber,
                booking_reference: t.qrPayload.bookingReference,
                booking_id: t.qrPayload.bookingId,
                leg_index: t.qrPayload.legIndex,
                passenger_index: t.qrPayload.passengerIndex,
                trip_id: t.qrPayload.tripId,
                train_number: t.qrPayload.trainNumber,
                origin_station_id: t.qrPayload.originStationId,
                destination_station_id: t.qrPayload.destinationStationId,
                departure_date: t.qrPayload.departureDate,
                departure_time: t.qrPayload.departureTime,
                coach_number: t.qrPayload.coachNumber ?? 0,
                seat_number: t.qrPayload.seatNumber ?? '',
                issued_at: t.qrPayload.issuedAt,
            },
            qr_signature: t.qrSignature,
            issued_at: t.issuedAt ? t.issuedAt.toISOString() : '',
            used_at: t.usedAt ? t.usedAt.toISOString() : '',
        };
    }
}