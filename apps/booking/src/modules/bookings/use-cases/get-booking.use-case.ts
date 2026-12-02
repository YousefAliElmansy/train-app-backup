import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource } from 'typeorm';
import { ErrorCode } from '@app/common';
import { Booking } from '../entities/booking.entity';
import { BookingMapperHelper } from '../helpers/booking-mapper.helper';

@Injectable()
export class GetBookingUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly mapper: BookingMapperHelper,
    ) { }

    async execute(input: { booking_id: string; traveller_id: string }) {
        const booking = await this.dataSource.getRepository(Booking).findOne({
            where: { id: input.booking_id, travellerId: input.traveller_id },
            relations: ['passengers', 'legs', 'legs.seats'],
        });

        if (!booking) {
            throw new RpcException({
                code: GrpcStatus.NOT_FOUND,
                message: JSON.stringify({ code: ErrorCode.BOOKING_NOT_FOUND, message: 'Booking not found.' }),
            });
        }

        return this.mapper.toResponse(booking, new Date());
    }
}