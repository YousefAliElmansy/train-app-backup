import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Ticket } from '../entities/ticket.entity';
import { GetBookingTicketsUseCase } from './get-booking-tickets.use-case';

@Injectable()
export class GetTravellerTicketsUseCase {
    constructor(
        @InjectRepository(Ticket)
        private readonly ticketRepo: Repository<Ticket>,
        private readonly getBookingTicketsUseCase: GetBookingTicketsUseCase,
    ) { }

    async execute(input: { traveller_id: string }) {
        const tickets = await this.ticketRepo.find({
            where: { travellerId: input.traveller_id },
            order: { issuedAt: 'DESC', legIndex: 'ASC', passengerIndex: 'ASC' },
        });

        return {
            tickets: tickets.map((t) => this.getBookingTicketsUseCase.mapTicket(t)),
        };
    }
}