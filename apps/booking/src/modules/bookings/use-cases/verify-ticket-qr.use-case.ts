import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Ticket, TicketQrPayload, TicketStatus } from '../entities/ticket.entity';
import { TicketIssuanceHelper } from '../helpers/ticket-issuance.helper';
import { GetBookingTicketsUseCase } from './get-booking-tickets.use-case';

@Injectable()
export class VerifyTicketQrUseCase {
    constructor(
        @InjectRepository(Ticket)
        private readonly ticketRepo: Repository<Ticket>,
        private readonly ticketIssuance: TicketIssuanceHelper,
        private readonly getBookingTicketsUseCase: GetBookingTicketsUseCase,
    ) { }

    async execute(input: {
        qr_payload_json?: string;
        qr_signature?: string;
        ticket_number?: string;
    }) {
        let parsedPayload: TicketQrPayload | null = null;
        let signature = input.qr_signature ?? '';
        let ticketNumber = input.ticket_number ?? '';

        if (input.qr_payload_json) {
            try {
                const rawPayload = JSON.parse(input.qr_payload_json) as Record<string, any>;
                parsedPayload = rawPayload as TicketQrPayload;
                ticketNumber =
                    ticketNumber ||
                    (typeof rawPayload.ticketNumber === 'string' ? rawPayload.ticketNumber : '') ||
                    (typeof rawPayload.ticket_number === 'string' ? rawPayload.ticket_number : '');
            } catch {
                return {
                    valid: false,
                    reason: 'INVALID_PAYLOAD',
                    ticket: null,
                };
            }
        }

        const ticket = ticketNumber
            ? await this.ticketRepo.findOne({ where: { ticketNumber } })
            : null;

        if (!ticket) {
            return {
                valid: false,
                reason: 'TICKET_NOT_FOUND',
                ticket: null,
            };
        }

        const payloadToVerify = parsedPayload ?? ticket.qrPayload;
        const sigToVerify = signature || ticket.qrSignature;

        const sigValid =
            this.ticketIssuance.verifyQrSignature(payloadToVerify, sigToVerify) &&
            ticket.qrSignature === sigToVerify;

        if (!sigValid) {
            return {
                valid: false,
                reason: 'INVALID_SIGNATURE',
                ticket: this.getBookingTicketsUseCase.mapTicket(ticket),
            };
        }

        if (ticket.status === TicketStatus.CANCELLED) {
            return {
                valid: false,
                reason: 'TICKET_CANCELLED',
                ticket: this.getBookingTicketsUseCase.mapTicket(ticket),
            };
        }

        if (ticket.status === TicketStatus.USED) {
            return {
                valid: false,
                reason: 'TICKET_USED',
                ticket: this.getBookingTicketsUseCase.mapTicket(ticket),
            };
        }

        return {
            valid: true,
            reason: 'VALID',
            ticket: this.getBookingTicketsUseCase.mapTicket(ticket),
        };
    }
}