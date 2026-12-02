import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EntityManager } from 'typeorm';
import { Booking } from '../entities/booking.entity';
import { Ticket, TicketQrPayload, TicketStatus } from '../entities/ticket.entity';
import { TicketIssuanceHelper } from './ticket-issuance.helper';

describe('TicketIssuanceHelper', () => {
    let helper: TicketIssuanceHelper;
    let configServiceMock: { get: jest.Mock };
    let entityManagerMock: {
        findOne: jest.Mock;
        create: jest.Mock;
        save: jest.Mock;
    };

    const qrSecret = 'test-ticket-qr-secret';

    const buildSampleQrPayload = (overrides: Partial<TicketQrPayload> = {}): TicketQrPayload => ({
        ticketNumber: 'TKT-ENRBABDF49D-L1P1-ABC123',
        bookingReference: 'ENR-BABDF49D',
        bookingId: 'booking-1',
        legIndex: 0,
        passengerIndex: 0,
        tripId: 'trip-905',
        trainNumber: '905',
        originStationId: 'stn-cai',
        destinationStationId: 'stn-sdg',
        departureDate: '2026-12-15',
        departureTime: '08:00',
        coachNumber: 3,
        seatNumber: '2',
        issuedAt: '2026-12-02T14:00:00.000Z',
        ...overrides,
    });

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

        configServiceMock = {
            get: jest.fn((key: string) => {
                if (key === 'booking.tickets.qrSecret') return qrSecret;
                return undefined;
            }),
        };

        entityManagerMock = {
            findOne: jest.fn().mockResolvedValue(null),
            create: jest.fn((_entity, dto) => dto),
            save: jest.fn(async (_entity, dto) => ({ id: 'saved-ticket-id', ...dto })),
        };

        helper = new TicketIssuanceHelper(configServiceMock as unknown as ConfigService);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('signQrPayload & verifyQrSignature', () => {
        it('should sign a QR payload and verify valid camelCase or snake_case payloads', () => {
            const payload = buildSampleQrPayload();
            const sig = helper.signQrPayload(payload);

            expect(typeof sig).toBe('string');
            expect(sig.length).toBeGreaterThan(0);
            expect(helper.verifyQrSignature(payload, sig)).toBe(true);

            const snakePayload = {
                ticket_number: payload.ticketNumber,
                booking_reference: payload.bookingReference,
                booking_id: payload.bookingId,
                leg_index: payload.legIndex,
                passenger_index: payload.passengerIndex,
                trip_id: payload.tripId,
                train_number: payload.trainNumber,
                origin_station_id: payload.originStationId,
                destination_station_id: payload.destinationStationId,
                departure_date: payload.departureDate,
                departure_time: payload.departureTime,
                coach_number: payload.coachNumber,
                seat_number: payload.seatNumber,
                issued_at: payload.issuedAt,
            };

            expect(helper.verifyQrSignature(snakePayload, sig)).toBe(true);
        });

        it('should reject empty signature, tampered payload, or mismatched signature', () => {
            const payload = buildSampleQrPayload();
            const sig = helper.signQrPayload(payload);

            expect(helper.verifyQrSignature(payload, '')).toBe(false);
            expect(helper.verifyQrSignature(payload, 'invalid-signature')).toBe(false);
            expect(
                helper.verifyQrSignature({ ...payload, seatNumber: '99' }, sig),
            ).toBe(false);
        });
    });

    describe('issueTicketsForBookingInTx', () => {
        it('should throw when booking is not found', async () => {
            entityManagerMock.findOne.mockResolvedValueOnce(null);

            await expect(
                helper.issueTicketsForBookingInTx(
                    entityManagerMock as unknown as EntityManager,
                    'missing-booking',
                ),
            ).rejects.toThrow('Booking [missing-booking] not found during ticket issuance');
        });

        it('should issue tickets for sorted legs and passengers with seat assignment and QR signature', async () => {
            const issuedAt = new Date('2026-12-02T14:00:00.000Z');
            const fullBooking = {
                id: 'booking-1',
                bookingReference: 'ENR-BABDF49D',
                travellerId: 'traveller-1',
                passengers: [
                    {
                        id: 'pax-2',
                        passengerIndex: 1,
                        firstName: 'Mohamed',
                        lastName: 'Abdo',
                        maskedNationalId: '3010720*****20',
                    },
                    {
                        id: 'pax-1',
                        passengerIndex: 0,
                        firstName: 'Yousef',
                        lastName: 'Elmansy',
                        maskedNationalId: '3010101*****67',
                    },
                ],
                legs: [
                    {
                        id: 'leg-1',
                        legIndex: 0,
                        tripId: 'trip-905',
                        trainNumber: '905',
                        trainType: 'TALGO',
                        originStationId: 'stn-cai',
                        originStationName: 'محطة رمسيس',
                        destinationStationId: 'stn-sdg',
                        destinationStationName: 'محطة سيدي جابر',
                        departureDate: '2026-12-15',
                        departureTime: '08:00',
                        arrivalTime: '10:35',
                        classCode: 'SECOND_AC',
                        className: 'ثانية مكيفة',
                        unitPricePiasters: 12000,
                        seats: [
                            {
                                passengerIndex: 0,
                                coachNo: 3,
                                seatNo: '2',
                                unitPricePiasters: 12000,
                            },
                        ],
                    },
                ],
            };

            entityManagerMock.findOne
                .mockResolvedValueOnce(fullBooking)
                .mockResolvedValueOnce(null)
                .mockResolvedValueOnce(null);

            const tickets = await helper.issueTicketsForBookingInTx(
                entityManagerMock as unknown as EntityManager,
                'booking-1',
                issuedAt,
            );

            expect(tickets).toHaveLength(2);
            expect(entityManagerMock.save).toHaveBeenCalledTimes(2);

            // First ticket (passengerIndex 0 -> has seat 3/2)
            expect(tickets[0]).toEqual(
                expect.objectContaining({
                    bookingId: 'booking-1',
                    bookingLegId: 'leg-1',
                    bookingPassengerId: 'pax-1',
                    status: TicketStatus.ISSUED,
                    passengerIndex: 0,
                    coachNumber: 3,
                    seatNumber: '2',
                    farePiasters: 12000,
                    issuedAt,
                    usedAt: null,
                }),
            );
            expect(tickets[0].ticketNumber).toMatch(/^TKT-ENRBABDF49D-L1P1-[0-9A-F]{6}$/);
            expect(
                helper.verifyQrSignature(tickets[0].qrPayload, tickets[0].qrSignature),
            ).toBe(true);

            // Second ticket (passengerIndex 1 -> no seat assignment -> null coach/seat, leg unitPrice)
            expect(tickets[1]).toEqual(
                expect.objectContaining({
                    bookingId: 'booking-1',
                    bookingLegId: 'leg-1',
                    bookingPassengerId: 'pax-2',
                    passengerIndex: 1,
                    coachNumber: null,
                    seatNumber: null,
                    farePiasters: 12000,
                }),
            );
            expect(tickets[1].ticketNumber).toMatch(/^TKT-ENRBABDF49D-L1P2-[0-9A-F]{6}$/);
        });

        it('should return existing ticket without creating a duplicate when ticket already exists', async () => {
            const existingTicket = {
                id: 'existing-tkt-1',
                ticketNumber: 'TKT-ENRBABDF49D-L1P1-111111',
            } as Ticket;

            const fullBooking = {
                id: 'booking-1',
                bookingReference: 'ENR-BABDF49D',
                travellerId: 'traveller-1',
                passengers: [{ id: 'pax-1', passengerIndex: 0, firstName: 'Yousef', lastName: 'Elmansy', maskedNationalId: '3010101*****67' }],
                legs: [
                    {
                        id: 'leg-1',
                        legIndex: 0,
                        tripId: 'trip-905',
                        trainNumber: '905',
                        trainType: 'TALGO',
                        originStationId: 'stn-cai',
                        originStationName: 'محطة رمسيس',
                        destinationStationId: 'stn-sdg',
                        destinationStationName: 'محطة سيدي جابر',
                        departureDate: '2026-12-15',
                        departureTime: '08:00',
                        arrivalTime: '10:35',
                        classCode: 'SECOND_AC',
                        className: 'ثانية مكيفة',
                        unitPricePiasters: 12000,
                        seats: [],
                    },
                ],
            };

            entityManagerMock.findOne
                .mockResolvedValueOnce(fullBooking)
                .mockResolvedValueOnce(existingTicket);

            const tickets = await helper.issueTicketsForBookingInTx(
                entityManagerMock as unknown as EntityManager,
                'booking-1',
            );

            expect(tickets).toEqual([existingTicket]);
            expect(entityManagerMock.create).not.toHaveBeenCalled();
            expect(entityManagerMock.save).not.toHaveBeenCalled();
        });
    });
});