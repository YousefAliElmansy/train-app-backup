import { EntityManager } from 'typeorm';
import { OutboxEvent, OutboxStatus } from 'libs/outbox/src';
import { Ticket, TicketStatus } from '../entities/ticket.entity';
import { BookingOutboxHelper, mapTicketsForEventPayload } from './booking-outbox.helper';

describe('mapTicketsForEventPayload', () => {
    it('should map tickets into event payload objects with trimmed passenger full names', () => {
        const tickets = [
            {
                ticketNumber: 'TKT-100',
                status: TicketStatus.ISSUED ?? 'ISSUED',
                passengerIndex: 0,
                passengerFirstName: 'Yousef',
                passengerLastName: 'Elmansy',
                maskedNationalId: '3010101*****67',
                legIndex: 0,
                trainNumber: '905',
                trainType: 'TALGO',
                originStationName: 'محطة رمسيس',
                destinationStationName: 'محطة سيدي جابر',
                departureDate: '2026-12-15',
                departureTime: '08:00',
                arrivalTime: '10:35',
                classCode: 'SECOND_AC',
                className: 'ثانية مكيفة',
                farePiasters: 12000,
                coachNumber: 3,
                seatNumber: '2',
                qrSignature: 'sig-123',
            },
            {
                ticketNumber: 'TKT-101',
                status: 'ISSUED',
                passengerIndex: 1,
                passengerFirstName: 'Ali',
                passengerLastName: '',
                maskedNationalId: '3010720*****20',
                legIndex: 0,
                trainNumber: '905',
                trainType: 'TALGO',
                originStationName: 'محطة رمسيس',
                destinationStationName: 'محطة سيدي جابر',
                departureDate: '2026-12-15',
                departureTime: '08:00',
                arrivalTime: '10:35',
                classCode: 'SECOND_AC',
                className: 'ثانية مكيفة',
                farePiasters: 12000,
                coachNumber: 3,
                seatNumber: '3',
                qrSignature: 'sig-124',
            },
        ] as unknown as Ticket[];

        const mapped = mapTicketsForEventPayload(tickets);

        expect(mapped).toEqual([
            {
                ticketNumber: 'TKT-100',
                status: TicketStatus.ISSUED ?? 'ISSUED',
                passengerIndex: 0,
                passengerName: 'Yousef Elmansy',
                maskedNationalId: '3010101*****67',
                legIndex: 0,
                trainNumber: '905',
                trainType: 'TALGO',
                originStationName: 'محطة رمسيس',
                destinationStationName: 'محطة سيدي جابر',
                departureDate: '2026-12-15',
                departureTime: '08:00',
                arrivalTime: '10:35',
                classCode: 'SECOND_AC',
                className: 'ثانية مكيفة',
                farePiasters: 12000,
                coachNumber: 3,
                seatNumber: '2',
                qrSignature: 'sig-123',
            },
            {
                ticketNumber: 'TKT-101',
                status: 'ISSUED',
                passengerIndex: 1,
                passengerName: 'Ali',
                maskedNationalId: '3010720*****20',
                legIndex: 0,
                trainNumber: '905',
                trainType: 'TALGO',
                originStationName: 'محطة رمسيس',
                destinationStationName: 'محطة سيدي جابر',
                departureDate: '2026-12-15',
                departureTime: '08:00',
                arrivalTime: '10:35',
                classCode: 'SECOND_AC',
                className: 'ثانية مكيفة',
                farePiasters: 12000,
                coachNumber: 3,
                seatNumber: '3',
                qrSignature: 'sig-124',
            },
        ]);
    });

    it('should return an empty array when tickets list is empty', () => {
        expect(mapTicketsForEventPayload([])).toEqual([]);
    });
});

describe('BookingOutboxHelper', () => {
    let helper: BookingOutboxHelper;
    let entityManagerMock: {
        create: jest.Mock;
        save: jest.Mock;
    };

    beforeEach(() => {
        entityManagerMock = {
            create: jest.fn((_entity, dto) => dto),
            save: jest.fn().mockResolvedValue({}),
        };

        helper = new BookingOutboxHelper();
    });

    describe('enqueueEvent', () => {
        it('should create and save a PENDING OutboxEvent with provided correlationId', async () => {
            const payload = { bookingId: 'booking-1', reason: 'TEST' };

            await helper.enqueueEvent(entityManagerMock as unknown as EntityManager, {
                eventType: 'booking.cancelled',
                aggregateId: 'booking-1',
                payload,
                correlationId: 'corr-999',
            });

            expect(entityManagerMock.create).toHaveBeenCalledWith(
                OutboxEvent,
                expect.objectContaining({
                    event_id: expect.any(String),
                    event_type: 'booking.cancelled',
                    event_version: 1,
                    destination_exchange: 'enr.events',
                    routing_key: 'booking.cancelled',
                    aggregate_type: 'booking',
                    aggregate_id: 'booking-1',
                    payload,
                    headers: { correlationId: 'corr-999' },
                    status: OutboxStatus.PENDING,
                }),
            );
            expect(entityManagerMock.save).toHaveBeenCalledWith(OutboxEvent, expect.any(Object));
        });

        it('should fallback correlationId to aggregateId when not explicitly provided', async () => {
            await helper.enqueueEvent(entityManagerMock as unknown as EntityManager, {
                eventType: 'booking.expired',
                aggregateId: 'booking-2',
                payload: { bookingId: 'booking-2' },
            });

            expect(entityManagerMock.create).toHaveBeenCalledWith(
                OutboxEvent,
                expect.objectContaining({
                    event_type: 'booking.expired',
                    routing_key: 'booking.expired',
                    aggregate_id: 'booking-2',
                    headers: { correlationId: 'booking-2' },
                    status: OutboxStatus.PENDING,
                }),
            );
        });
    });
});