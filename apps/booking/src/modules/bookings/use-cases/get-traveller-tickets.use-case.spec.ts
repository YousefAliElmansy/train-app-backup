import { Repository } from 'typeorm';
import { Ticket, TicketStatus } from '../entities/ticket.entity';
import { GetBookingTicketsUseCase } from './get-booking-tickets.use-case';
import { GetTravellerTicketsUseCase } from './get-traveller-tickets.use-case';

describe('GetTravellerTicketsUseCase', () => {
    let useCase: GetTravellerTicketsUseCase;
    let ticketRepoMock: { find: jest.Mock };
    let getBookingTicketsUseCaseMock: { mapTicket: jest.Mock };

    const buildTicket = (overrides: Partial<Ticket> = {}): Ticket =>
        ({
            id: 'ticket-1',
            ticketNumber: 'TKT-905-001',
            bookingId: 'booking-1',
            bookingReference: 'ENR-905-001',
            travellerId: 'traveller-1',
            status: TicketStatus.ISSUED,
            issuedAt: new Date('2026-12-02T14:00:00.000Z'),
            legIndex: 0,
            passengerIndex: 0,
            ...overrides,
        }) as unknown as Ticket;

    beforeEach(() => {
        ticketRepoMock = {
            find: jest.fn().mockResolvedValue([]),
        };

        getBookingTicketsUseCaseMock = {
            mapTicket: jest.fn((t: Ticket) => ({
                id: t.id,
                ticket_number: t.ticketNumber,
            })),
        };

        useCase = new GetTravellerTicketsUseCase(
            ticketRepoMock as unknown as Repository<Ticket>,
            getBookingTicketsUseCaseMock as unknown as GetBookingTicketsUseCase,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('execute', () => {
        it('should query tickets for traveller ordered by issuedAt DESC, legIndex ASC, passengerIndex ASC and map each ticket', async () => {
            const ticket1 = buildTicket({ id: 'ticket-1', ticketNumber: 'TKT-905-001' });
            const ticket2 = buildTicket({
                id: 'ticket-2',
                ticketNumber: 'TKT-905-002',
                passengerIndex: 1,
            });
            ticketRepoMock.find.mockResolvedValueOnce([ticket1, ticket2]);

            const result = await useCase.execute({ traveller_id: 'traveller-1' });

            expect(ticketRepoMock.find).toHaveBeenCalledWith({
                where: { travellerId: 'traveller-1' },
                order: { issuedAt: 'DESC', legIndex: 'ASC', passengerIndex: 'ASC' },
            });
            expect(getBookingTicketsUseCaseMock.mapTicket).toHaveBeenCalledTimes(2);
            expect(getBookingTicketsUseCaseMock.mapTicket).toHaveBeenNthCalledWith(1, ticket1);
            expect(getBookingTicketsUseCaseMock.mapTicket).toHaveBeenNthCalledWith(2, ticket2);
            expect(result).toEqual({
                tickets: [
                    { id: 'ticket-1', ticket_number: 'TKT-905-001' },
                    { id: 'ticket-2', ticket_number: 'TKT-905-002' },
                ],
            });
        });

        it('should return an empty tickets array when traveller has no tickets', async () => {
            ticketRepoMock.find.mockResolvedValueOnce([]);

            const result = await useCase.execute({ traveller_id: 'traveller-empty' });

            expect(ticketRepoMock.find).toHaveBeenCalledWith({
                where: { travellerId: 'traveller-empty' },
                order: { issuedAt: 'DESC', legIndex: 'ASC', passengerIndex: 'ASC' },
            });
            expect(getBookingTicketsUseCaseMock.mapTicket).not.toHaveBeenCalled();
            expect(result).toEqual({ tickets: [] });
        });
    });
});