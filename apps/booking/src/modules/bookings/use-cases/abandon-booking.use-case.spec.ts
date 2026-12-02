import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource } from 'typeorm';
import { ErrorCode } from '@app/common';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { BookingSagaOrchestratorHelper } from '../helpers/booking-saga-orchestrator.helper';
import { AbandonBookingUseCase } from './abandon-booking.use-case';

describe('AbandonBookingUseCase', () => {
    let useCase: AbandonBookingUseCase;
    let bookingRepoMock: { findOne: jest.Mock };
    let dataSourceMock: { getRepository: jest.Mock };
    let sagaOrchestratorMock: { compensateAndCancel: jest.Mock };

    const buildBooking = (overrides: Partial<Booking> = {}): Booking =>
        ({
            id: 'booking-1',
            travellerId: 'traveller-1',
            status: BookingStatus.DRAFT,
            ...overrides,
        }) as Booking;

    beforeEach(() => {
        bookingRepoMock = {
            findOne: jest.fn().mockResolvedValue(null),
        };

        dataSourceMock = {
            getRepository: jest.fn().mockReturnValue(bookingRepoMock),
        };

        sagaOrchestratorMock = {
            compensateAndCancel: jest.fn().mockResolvedValue({
                seatsReleased: true,
                lateCaptureDetected: false,
            }),
        };

        useCase = new AbandonBookingUseCase(
            dataSourceMock as unknown as DataSource,
            sagaOrchestratorMock as unknown as BookingSagaOrchestratorHelper,
        );
    });

    describe('execute', () => {
        it('should throw RpcException with BOOKING_NOT_FOUND when booking does not belong to traveller or does not exist', async () => {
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
            });
            expect(caught).toBeInstanceOf(RpcException);
            expect((caught as RpcException).getError()).toEqual({
                code: GrpcStatus.NOT_FOUND,
                message: JSON.stringify({
                    code: ErrorCode.BOOKING_NOT_FOUND,
                    message: 'Booking not found.',
                }),
            });
            expect(sagaOrchestratorMock.compensateAndCancel).not.toHaveBeenCalled();
        });

        it('should return idempotent response when booking is already ABANDONED', async () => {
            const abandonedBooking = buildBooking({ status: BookingStatus.ABANDONED });
            bookingRepoMock.findOne.mockResolvedValueOnce(abandonedBooking);

            const result = await useCase.execute({
                booking_id: 'booking-1',
                traveller_id: 'traveller-1',
            });

            expect(result).toEqual({
                booking_id: 'booking-1',
                status: BookingStatus.ABANDONED,
                seats_released: true,
            });
            expect(sagaOrchestratorMock.compensateAndCancel).not.toHaveBeenCalled();
            expect(bookingRepoMock.findOne).toHaveBeenCalledTimes(1);
        });

        it('should throw RpcException with FAILED_PRECONDITION when booking is CONFIRMED', async () => {
            const confirmedBooking = buildBooking({ status: BookingStatus.CONFIRMED });
            bookingRepoMock.findOne.mockResolvedValueOnce(confirmedBooking);

            let caught: unknown;
            try {
                await useCase.execute({
                    booking_id: 'booking-1',
                    traveller_id: 'traveller-1',
                });
            } catch (err) {
                caught = err;
            }

            expect(caught).toBeInstanceOf(RpcException);
            expect((caught as RpcException).getError()).toEqual({
                code: GrpcStatus.FAILED_PRECONDITION,
                message: JSON.stringify({
                    code: ErrorCode.VALIDATION_FAILED,
                    message: 'Confirmed bookings cannot be abandoned; use cancellation flow.',
                }),
            });
            expect(sagaOrchestratorMock.compensateAndCancel).not.toHaveBeenCalled();
        });

        it('should compensate with ABANDONED_BY_TRAVELLER and return updated booking status and seats_released', async () => {
            const activeBooking = buildBooking({ status: BookingStatus.AWAITING_PAYMENT });
            const reloadedBooking = buildBooking({ status: BookingStatus.ABANDONED });

            bookingRepoMock.findOne
                .mockResolvedValueOnce(activeBooking)
                .mockResolvedValueOnce(reloadedBooking);
            sagaOrchestratorMock.compensateAndCancel.mockResolvedValueOnce({
                seatsReleased: true,
                lateCaptureDetected: false,
            });

            const result = await useCase.execute({
                booking_id: 'booking-1',
                traveller_id: 'traveller-1',
                correlation_id: 'corr-1',
            });

            expect(sagaOrchestratorMock.compensateAndCancel).toHaveBeenCalledWith(
                activeBooking,
                'ABANDONED_BY_TRAVELLER',
                BookingStatus.ABANDONED,
            );
            expect(bookingRepoMock.findOne).toHaveBeenNthCalledWith(2, {
                where: { id: 'booking-1' },
            });
            expect(result).toEqual({
                booking_id: 'booking-1',
                status: BookingStatus.ABANDONED,
                seats_released: true,
            });
        });

        it('should fallback to BookingStatus.ABANDONED if reloaded booking is null', async () => {
            const activeBooking = buildBooking({ status: BookingStatus.DRAFT });
            bookingRepoMock.findOne
                .mockResolvedValueOnce(activeBooking)
                .mockResolvedValueOnce(null);
            sagaOrchestratorMock.compensateAndCancel.mockResolvedValueOnce({
                seatsReleased: false,
                lateCaptureDetected: false,
            });

            const result = await useCase.execute({
                booking_id: 'booking-1',
                traveller_id: 'traveller-1',
            });

            expect(result).toEqual({
                booking_id: 'booking-1',
                status: BookingStatus.ABANDONED,
                seats_released: false,
            });
        });
    });
});