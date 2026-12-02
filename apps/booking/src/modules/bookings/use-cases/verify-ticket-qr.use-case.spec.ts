import { Repository } from 'typeorm';
import { Ticket, TicketQrPayload, TicketStatus } from '../entities/ticket.entity';
import { TicketIssuanceHelper } from '../helpers/ticket-issuance.helper';
import { GetBookingTicketsUseCase } from './get-booking-tickets.use-case';
import { VerifyTicketQrUseCase } from './verify-ticket-qr.use-case';

describe('VerifyTicketQrUseCase', () => {
    let useCase: VerifyTicketQrUseCase;
    let ticketRepoMock: { findOne: jest.Mock };
    let ticketIssuanceMock: { verifyQrSignature: jest.Mock };
    let getBookingTicketsUseCaseMock: { mapTicket: jest.Mock };

    const sampleQrPayload = {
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
        coachNumber: 2,
        seatNumber: '10',
        issuedAt: '2026-12-02T14:00:00.000Z',
    } as unknown as TicketQrPayload;

    const buildTicket = (overrides: Partial<Ticket> = {}): Ticket =>
        ({
            id: 'ticket-1',
            ticketNumber: 'TKT-905-001',
            status: TicketStatus.ISSUED,
            qrPayload: sampleQrPayload,
            qrSignature: 'valid-sig-123',
            ...overrides,
        }) as unknown as Ticket;

    const mappedTicket = {
        id: 'ticket-1',
        ticket_number: 'TKT-905-001',
        status: TicketStatus.ISSUED,
    };

    beforeEach(() => {
        ticketRepoMock = {
            findOne: jest.fn().mockResolvedValue(null),
        };

        ticketIssuanceMock = {
            verifyQrSignature: jest.fn().mockReturnValue(true),
        };

        getBookingTicketsUseCaseMock = {
            mapTicket: jest.fn().mockReturnValue(mappedTicket),
        };

        useCase = new VerifyTicketQrUseCase(
            ticketRepoMock as unknown as Repository<Ticket>,
            ticketIssuanceMock as unknown as TicketIssuanceHelper,
            getBookingTicketsUseCaseMock as unknown as GetBookingTicketsUseCase,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('execute', () => {
        it('should return INVALID_PAYLOAD when qr_payload_json is malformed JSON', async () => {
            const result = await useCase.execute({
                qr_payload_json: '{not-valid-json',
                qr_signature: 'valid-sig-123',
            });

            expect(result).toEqual({
                valid: false,
                reason: 'INVALID_PAYLOAD',
                ticket: null,
            });
            expect(ticketRepoMock.findOne).not.toHaveBeenCalled();
        });

        it('should return TICKET_NOT_FOUND when no ticket number is resolved or ticket does not exist', async () => {
            const noNumberResult = await useCase.execute({});
            expect(noNumberResult).toEqual({
                valid: false,
                reason: 'TICKET_NOT_FOUND',
                ticket: null,
            });
            expect(ticketRepoMock.findOne).not.toHaveBeenCalled();

            ticketRepoMock.findOne.mockResolvedValueOnce(null);
            const missingResult = await useCase.execute({
                ticket_number: 'TKT-MISSING',
                qr_signature: 'sig',
            });
            expect(ticketRepoMock.findOne).toHaveBeenCalledWith({
                where: { ticketNumber: 'TKT-MISSING' },
            });
            expect(missingResult).toEqual({
                valid: false,
                reason: 'TICKET_NOT_FOUND',
                ticket: null,
            });
        });

        it('should extract ticketNumber from camelCase or snake_case qr_payload_json and verify valid ISSUED ticket', async () => {
            const ticket = buildTicket();
            ticketRepoMock.findOne.mockResolvedValueOnce(ticket);

            const camelResult = await useCase.execute({
                qr_payload_json: JSON.stringify(sampleQrPayload),
                qr_signature: 'valid-sig-123',
            });

            expect(ticketRepoMock.findOne).toHaveBeenCalledWith({
                where: { ticketNumber: 'TKT-905-001' },
            });
            expect(ticketIssuanceMock.verifyQrSignature).toHaveBeenCalledWith(
                sampleQrPayload,
                'valid-sig-123',
            );
            expect(getBookingTicketsUseCaseMock.mapTicket).toHaveBeenCalledWith(ticket);
            expect(camelResult).toEqual({
                valid: true,
                reason: 'VALID',
                ticket: mappedTicket,
            });

            const snakeTicket = buildTicket({ ticketNumber: 'TKT-SNAKE-9' });
            ticketRepoMock.findOne.mockResolvedValueOnce(snakeTicket);

            const snakeResult = await useCase.execute({
                qr_payload_json: JSON.stringify({ ticket_number: 'TKT-SNAKE-9' }),
            });

            expect(ticketRepoMock.findOne).toHaveBeenCalledWith({
                where: { ticketNumber: 'TKT-SNAKE-9' },
            });
            expect(ticketIssuanceMock.verifyQrSignature).toHaveBeenLastCalledWith(
                { ticket_number: 'TKT-SNAKE-9' },
                'valid-sig-123',
            );
            expect(snakeResult).toEqual({
                valid: true,
                reason: 'VALID',
                ticket: mappedTicket,
            });
        });

        it('should return INVALID_SIGNATURE when signature helper rejects or signature mismatches stored ticket signature', async () => {
            const ticket = buildTicket({ qrSignature: 'stored-sig' });
            ticketRepoMock.findOne.mockResolvedValueOnce(ticket);
            ticketIssuanceMock.verifyQrSignature.mockReturnValueOnce(false);

            const rejectedResult = await useCase.execute({
                ticket_number: 'TKT-905-001',
                qr_signature: 'bad-sig',
            });

            expect(rejectedResult).toEqual({
                valid: false,
                reason: 'INVALID_SIGNATURE',
                ticket: mappedTicket,
            });

            ticketRepoMock.findOne.mockResolvedValueOnce(ticket);
            ticketIssuanceMock.verifyQrSignature.mockReturnValueOnce(true);

            const mismatchedResult = await useCase.execute({
                ticket_number: 'TKT-905-001',
                qr_signature: 'other-valid-looking-sig',
            });

            expect(mismatchedResult).toEqual({
                valid: false,
                reason: 'INVALID_SIGNATURE',
                ticket: mappedTicket,
            });
        });

        it('should return TICKET_CANCELLED or TICKET_USED when ticket is not active', async () => {
            ticketRepoMock.findOne.mockResolvedValueOnce(
                buildTicket({ status: TicketStatus.CANCELLED }),
            );

            const cancelledResult = await useCase.execute({
                ticket_number: 'TKT-905-001',
                qr_signature: 'valid-sig-123',
            });

            expect(cancelledResult).toEqual({
                valid: false,
                reason: 'TICKET_CANCELLED',
                ticket: mappedTicket,
            });

            ticketRepoMock.findOne.mockResolvedValueOnce(
                buildTicket({ status: TicketStatus.USED }),
            );

            const usedResult = await useCase.execute({
                ticket_number: 'TKT-905-001',
                qr_signature: 'valid-sig-123',
            });

            expect(usedResult).toEqual({
                valid: false,
                reason: 'TICKET_USED',
                ticket: mappedTicket,
            });
        });
    });
});