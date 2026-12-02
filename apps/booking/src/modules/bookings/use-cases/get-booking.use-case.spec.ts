import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource } from 'typeorm';
import { ErrorCode } from '@app/common';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { BookingMapperHelper } from '../helpers/booking-mapper.helper';
import { GetBookingUseCase } from './get-booking.use-case';

describe('GetBookingUseCase', () => {
    let useCase: GetBookingUseCase;
    let bookingRepoMock: { findOne: jest.Mock };
    let dataSourceMock: { getRepository: jest.Mock };
    let mapperMock: { toResponse: jest.Mock };

    beforeEach(() => {
        bookingRepoMock = {
            findOne: jest.fn().mockResolvedValue(null),
        };

        dataSourceMock = {
            getRepository: jest.fn().mockReturnValue(bookingRepoMock),
        };

        mapperMock = {
            toResponse: jest.fn().mockReturnValue({
                booking_id: 'booking-1',
                status: BookingStatus.DRAFT,
            }),
        };

        useCase = new GetBookingUseCase(
            dataSourceMock as unknown as DataSource,
            mapperMock as unknown as BookingMapperHelper,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('execute', () => {
        it('should throw RpcException with NOT_FOUND and BOOKING_NOT_FOUND when booking is missing or does not belong to traveller', async () => {
            bookingRepoMock.findOne.mockResolvedValueOnce(null);

            let caught: unknown;
            try {
                await useCase.execute({
                    booking_id: 'booking-missing',
                    traveller_id: 'traveller-1',
                });
            } catch (err) {
                caught = err;
            }

            expect(dataSourceMock.getRepository).toHaveBeenCalledWith(Booking);
            expect(bookingRepoMock.findOne).toHaveBeenCalledWith({
                where: { id: 'booking-missing', travellerId: 'traveller-1' },
                relations: ['passengers', 'legs', 'legs.seats'],
            });
            expect(caught).toBeInstanceOf(RpcException);
            expect((caught as RpcException).getError()).toEqual({
                code: GrpcStatus.NOT_FOUND,
                message: JSON.stringify({
                    code: ErrorCode.BOOKING_NOT_FOUND,
                    message: 'Booking not found.',
                }),
            });
            expect(mapperMock.toResponse).not.toHaveBeenCalled();
        });

        it('should return mapped booking response when found for traveller', async () => {
            const booking = {
                id: 'booking-1',
                travellerId: 'traveller-1',
                status: BookingStatus.CONFIRMED,
                passengers: [],
                legs: [],
            } as unknown as Booking;
            const mappedResponse = {
                booking_id: 'booking-1',
                status: BookingStatus.CONFIRMED,
            };

            bookingRepoMock.findOne.mockResolvedValueOnce(booking);
            mapperMock.toResponse.mockReturnValueOnce(mappedResponse);

            const result = await useCase.execute({
                booking_id: 'booking-1',
                traveller_id: 'traveller-1',
            });

            expect(bookingRepoMock.findOne).toHaveBeenCalledWith({
                where: { id: 'booking-1', travellerId: 'traveller-1' },
                relations: ['passengers', 'legs', 'legs.seats'],
            });
            expect(mapperMock.toResponse).toHaveBeenCalledWith(booking, expect.any(Date));
            expect(result).toBe(mappedResponse);
        });
    });
});