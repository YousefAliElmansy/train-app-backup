import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { Repository } from 'typeorm';
import { ErrorCode } from '@app/common';
import { Booking } from '../entities/booking.entity';
import { Ticket, TicketStatus } from '../entities/ticket.entity';
import { GetBookingTicketsUseCase } from './get-booking-tickets.use-case';

describe('GetBookingTicketsUseCase', () => {
    let useCase: GetBookingTicketsUseCase;
    let bookingRepoMock: { findOne: jest.Mock };
    let ticketRepoMock: { find: jest.Mock };

    const buildBooking = (overrides: Partial<Booking> = {}): Booking =>
        ({
            id: 'booking-1',
            travellerId: 'traveller-1',
            ...overrides,
        }) as unknown as Booking;

    const buildTicket = (overrides: Partial<Ticket> = {}): Ticket =>
        ({
            id: 'ticket-1',
            ticketNumber: 'TKT-905-001',
            bookingId: 'booking-1',
            bookingReference: 'ENR-905-001',
            travellerId: 'traveller-1',
            status: TicketStatus.ISSUED,
            passengerIndex: 0,
            passengerFirstName: 'Yousef',
            passengerLastName: 'Elmansy',
            maskedNationalId: '301**********567',
            legIndex: 0,
            tripId: 'trip-905',
            trainNumber: '905',
            trainType: 'Talgo',
            originStationId: 'CAI-RMS',
            originStationName: 'Cairo Ramses',
            destinationStationId: 'ALX-SDG',
            destinationStationName: 'Alexandria Sidi Gaber',
            departureDate: '2026-12-15',
            departureTime: '08:00',
            arrivalTime: '10:30',
            classCode: 'FIRST_AC',
            className: 'First Class',
            farePiasters: 15000,
            coachNumber: 3,
            seatNumber: '12',
            qrPayload: {
                ticketNumber: 'TKT-905-001',
                bookingReference: 'ENR-905-001',
                bookingId: 'booking-1',
                legIndex: 0,
                passengerIndex: 0,
                tripId: 'trip-905',
                trainNumber: '905',
                originStationId: 'CAI-RMS',
                destinationStationId: 'ALX-SDG',
                departureDate: '2026-12-15',
                departureTime: '08:00',
                coachNumber: 3,
                seatNumber: '12',
                issuedAt: '2026-12-02T14:00:00.000Z',
            },
            qrSignature: 'sig-abc-123',
            issuedAt: new Date('2026-12-02T14:00:00.000Z'),
            usedAt: null,
            ...overrides,
        }) as unknown as Ticket;

    beforeEach(() => {
        bookingRepoMock = {
            findOne: jest.fn().mockResolvedValue(null),
        };

        ticketRepoMock = {
            find: jest.fn().mockResolvedValue([]),
        };

        useCase = new GetBookingTicketsUseCase(
            bookingRepoMock as unknown as Repository<Booking>,
            ticketRepoMock as unknown as Repository<Ticket>,
        );
    });

    const expectRpcError = async (
        fn: () => Promise<unknown>,
        expectedGrpc: GrpcStatus,
        expectedCode: ErrorCode,
    ) => {
        let caught: unknown;
        try {
            await fn();
        } catch (err) {
            caught = err;
        }
        expect(caught).toBeInstanceOf(RpcException);
        const errPayload = (caught as RpcException).getError() as {
            code: GrpcStatus;
            message: string;
        };
        expect(errPayload.code).toBe(expectedGrpc);
        expect(JSON.parse(errPayload.message).code).toBe(expectedCode);
    };

    describe('execute', () => {
        it('should throw NOT_FOUND when booking does not exist', async () => {
            bookingRepoMock.findOne.mockResolvedValueOnce(null);

            await expectRpcError(
                () =>
                    useCase.execute({
                        booking_id: 'missing-booking',
                        traveller_id: 'traveller-1',
                    }),
                GrpcStatus.NOT_FOUND,
                ErrorCode.BOOKING_NOT_FOUND,
            );

            expect(ticketRepoMock.find).not.toHaveBeenCalled();
        });

        it('should throw PERMISSION_DENIED with FORBIDDEN when booking belongs to another traveller', async () => {
            bookingRepoMock.findOne.mockResolvedValueOnce(
                buildBooking({ travellerId: 'other-traveller' }),
            );

            await expectRpcError(
                () =>
                    useCase.execute({
                        booking_id: 'booking-1',
                        traveller_id: 'traveller-1',
                    }),
                GrpcStatus.PERMISSION_DENIED,
                ErrorCode.FORBIDDEN,
            );

            expect(ticketRepoMock.find).not.toHaveBeenCalled();
        });

        it('should return ordered mapped tickets for authorized traveller', async () => {
            const usedAt = new Date('2026-12-15T08:05:00.000Z');
            const t1 = buildTicket({ id: 'ticket-1', legIndex: 0, passengerIndex: 0 });
            const t2 = buildTicket({
                id: 'ticket-2',
                ticketNumber: 'TKT-905-002',
                legIndex: 0,
                passengerIndex: 1,
                coachNumber: null,
                seatNumber: null,
                qrPayload: {
                    ticketNumber: 'TKT-905-002',
                    bookingReference: 'ENR-905-001',
                    bookingId: 'booking-1',
                    legIndex: 0,
                    passengerIndex: 1,
                    tripId: 'trip-905',
                    trainNumber: '905',
                    originStationId: 'CAI-RMS',
                    destinationStationId: 'ALX-SDG',
                    departureDate: '2026-12-15',
                    departureTime: '08:00',
                    coachNumber: null,
                    seatNumber: null,
                    issuedAt: '2026-12-02T14:00:00.000Z',
                },
                issuedAt: undefined,
                usedAt,
            });

            bookingRepoMock.findOne.mockResolvedValueOnce(buildBooking());
            ticketRepoMock.find.mockResolvedValueOnce([t1, t2]);

            const result = await useCase.execute({
                booking_id: 'booking-1',
                traveller_id: 'traveller-1',
            });

            expect(ticketRepoMock.find).toHaveBeenCalledWith({
                where: { bookingId: 'booking-1' },
                order: { legIndex: 'ASC', passengerIndex: 'ASC' },
            });

            expect(result).toEqual({
                tickets: [
                    {
                        id: 'ticket-1',
                        ticket_number: 'TKT-905-001',
                        booking_id: 'booking-1',
                        booking_reference: 'ENR-905-001',
                        traveller_id: 'traveller-1',
                        status: TicketStatus.ISSUED,
                        passenger_index: 0,
                        passenger_first_name: 'Yousef',
                        passenger_last_name: 'Elmansy',
                        masked_national_id: '301**********567',
                        leg_index: 0,
                        trip_id: 'trip-905',
                        train_number: '905',
                        train_type: 'Talgo',
                        origin_station_id: 'CAI-RMS',
                        origin_station_name: 'Cairo Ramses',
                        destination_station_id: 'ALX-SDG',
                        destination_station_name: 'Alexandria Sidi Gaber',
                        departure_date: '2026-12-15',
                        departure_time: '08:00',
                        arrival_time: '10:30',
                        class_code: 'FIRST_AC',
                        class_name: 'First Class',
                        fare_piasters: 15000,
                        coach_number: 3,
                        seat_number: '12',
                        qr_payload: {
                            ticket_number: 'TKT-905-001',
                            booking_reference: 'ENR-905-001',
                            booking_id: 'booking-1',
                            leg_index: 0,
                            passenger_index: 0,
                            trip_id: 'trip-905',
                            train_number: '905',
                            origin_station_id: 'CAI-RMS',
                            destination_station_id: 'ALX-SDG',
                            departure_date: '2026-12-15',
                            departure_time: '08:00',
                            coach_number: 3,
                            seat_number: '12',
                            issued_at: '2026-12-02T14:00:00.000Z',
                        },
                        qr_signature: 'sig-abc-123',
                        issued_at: '2026-12-02T14:00:00.000Z',
                        used_at: '',
                    },
                    {
                        id: 'ticket-2',
                        ticket_number: 'TKT-905-002',
                        booking_id: 'booking-1',
                        booking_reference: 'ENR-905-001',
                        traveller_id: 'traveller-1',
                        status: TicketStatus.ISSUED,
                        passenger_index: 1,
                        passenger_first_name: 'Yousef',
                        passenger_last_name: 'Elmansy',
                        masked_national_id: '301**********567',
                        leg_index: 0,
                        trip_id: 'trip-905',
                        train_number: '905',
                        train_type: 'Talgo',
                        origin_station_id: 'CAI-RMS',
                        origin_station_name: 'Cairo Ramses',
                        destination_station_id: 'ALX-SDG',
                        destination_station_name: 'Alexandria Sidi Gaber',
                        departure_date: '2026-12-15',
                        departure_time: '08:00',
                        arrival_time: '10:30',
                        class_code: 'FIRST_AC',
                        class_name: 'First Class',
                        fare_piasters: 15000,
                        coach_number: 0,
                        seat_number: '',
                        qr_payload: {
                            ticket_number: 'TKT-905-002',
                            booking_reference: 'ENR-905-001',
                            booking_id: 'booking-1',
                            leg_index: 0,
                            passenger_index: 1,
                            trip_id: 'trip-905',
                            train_number: '905',
                            origin_station_id: 'CAI-RMS',
                            destination_station_id: 'ALX-SDG',
                            departure_date: '2026-12-15',
                            departure_time: '08:00',
                            coach_number: 0,
                            seat_number: '',
                            issued_at: '2026-12-02T14:00:00.000Z',
                        },
                        qr_signature: 'sig-abc-123',
                        issued_at: '',
                        used_at: usedAt.toISOString(),
                    },
                ],
            });
        });
    });
});