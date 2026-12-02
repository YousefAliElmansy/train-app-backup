import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { EntityManager } from 'typeorm';
import { Booking } from '../entities/booking.entity';
import { BookingLeg } from '../entities/booking-leg.entity';
import { BookingPassenger } from '../entities/booking-passenger.entity';
import { Ticket, TicketQrPayload, TicketStatus } from '../entities/ticket.entity';

@Injectable()
export class TicketIssuanceHelper {
    private readonly logger = new Logger(TicketIssuanceHelper.name);

    constructor(private readonly config: ConfigService) { }

    private getQrSecret(): string {
        return (
            this.config.get<string>('booking.tickets.qrSecret') ??
            this.config.get<string>('TICKET_QR_SECRET') ??
            this.config.get<string>('booking.security.hmacSecret') ??
            'dev-ticket-qr-secret'
        );
    }

    private generateTicketNumber(
        bookingReference: string,
        legIndex: number,
        passengerIndex: number,
        nonce: string,
    ): string {
        const cleanRef = bookingReference.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 12);
        return `TKT-${cleanRef}-L${legIndex + 1}P${passengerIndex + 1}-${nonce}`;
    }

    private toCanonicalCamelPayload(raw: Record<string, any>): Record<string, any> {
        const pick = (camel: string, snake: string) =>
            raw[camel] !== undefined ? raw[camel] : raw[snake];

        return {
            ticketNumber: pick('ticketNumber', 'ticket_number'),
            bookingReference: pick('bookingReference', 'booking_reference'),
            bookingId: pick('bookingId', 'booking_id'),
            legIndex: pick('legIndex', 'leg_index'),
            passengerIndex: pick('passengerIndex', 'passenger_index'),
            tripId: pick('tripId', 'trip_id'),
            trainNumber: pick('trainNumber', 'train_number'),
            originStationId: pick('originStationId', 'origin_station_id'),
            destinationStationId: pick('destinationStationId', 'destination_station_id'),
            departureDate: pick('departureDate', 'departure_date'),
            departureTime: pick('departureTime', 'departure_time'),
            coachNumber: pick('coachNumber', 'coach_number'),
            seatNumber: pick('seatNumber', 'seat_number'),
            issuedAt: pick('issuedAt', 'issued_at'),
        };
    }

    private computeCanonicalHmac(obj: Record<string, any>): string {
        const secret = this.getQrSecret();
        const canonical = JSON.stringify(obj, Object.keys(obj).sort());
        return crypto.createHmac('sha256', secret).update(canonical).digest('base64url');
    }

    private timingSafeEqualStr(expected: string, actual: string): boolean {
        const a = Buffer.from(expected, 'utf8');
        const b = Buffer.from(actual ?? '', 'utf8');
        if (a.length !== b.length) return false;
        return crypto.timingSafeEqual(a, b);
    }

    public signQrPayload(payload: TicketQrPayload): string {
        return this.computeCanonicalHmac(payload as Record<string, any>);
    }

    public verifyQrSignature(payload: TicketQrPayload | Record<string, any>, signature: string): boolean {
        if (!signature) return false;

        const directExpected = this.computeCanonicalHmac(payload as Record<string, any>);
        if (this.timingSafeEqualStr(directExpected, signature)) {
            return true;
        }

        const camelNormalized = this.toCanonicalCamelPayload(payload as Record<string, any>);
        const normalizedExpected = this.computeCanonicalHmac(camelNormalized);
        return this.timingSafeEqualStr(normalizedExpected, signature);
    }

    async issueTicketsForBookingInTx(
        em: EntityManager,
        bookingId: string,
        issuedAt: Date = new Date(),
    ): Promise<Ticket[]> {
        const fullBooking = await em.findOne(Booking, {
            where: { id: bookingId },
            relations: {
                passengers: true,
                legs: {
                    seats: true,
                },
            },
        });

        if (!fullBooking) {
            throw new Error(`Booking [${bookingId}] not found during ticket issuance`);
        }

        const passengers = [...(fullBooking.passengers ?? [])].sort(
            (a, b) => a.passengerIndex - b.passengerIndex,
        );
        const legs = [...(fullBooking.legs ?? [])].sort(
            (a, b) => a.legIndex - b.legIndex,
        );

        const issuedTickets: Ticket[] = [];

        for (const leg of legs) {
            const seatsByPassenger = new Map<
                number,
                NonNullable<BookingLeg['seats']>[number]
            >();
            for (const seat of leg.seats ?? []) {
                seatsByPassenger.set(seat.passengerIndex, seat);
            }

            for (const passenger of passengers) {
                const existing = await em.findOne(Ticket, {
                    where: {
                        bookingLegId: leg.id,
                        bookingPassengerId: passenger.id,
                    },
                });

                if (existing) {
                    issuedTickets.push(existing);
                    continue;
                }

                const seat = seatsByPassenger.get(passenger.passengerIndex);
                const coachNumber = seat ? seat.coachNo : null;
                const seatNumber = seat ? seat.seatNo : null;
                const farePiasters = seat ? seat.unitPricePiasters : leg.unitPricePiasters;

                const nonce = crypto.randomBytes(3).toString('hex').toUpperCase();
                const ticketNumber = this.generateTicketNumber(
                    fullBooking.bookingReference,
                    leg.legIndex,
                    passenger.passengerIndex,
                    nonce,
                );

                const qrPayload: TicketQrPayload = {
                    ticketNumber,
                    bookingReference: fullBooking.bookingReference,
                    bookingId: fullBooking.id,
                    legIndex: leg.legIndex,
                    passengerIndex: passenger.passengerIndex,
                    tripId: leg.tripId,
                    trainNumber: leg.trainNumber,
                    originStationId: leg.originStationId,
                    destinationStationId: leg.destinationStationId,
                    departureDate: leg.departureDate,
                    departureTime: leg.departureTime,
                    coachNumber,
                    seatNumber,
                    issuedAt: issuedAt.toISOString(),
                };

                const qrSignature = this.signQrPayload(qrPayload);

                const ticket = em.create(Ticket, {
                    ticketNumber,
                    bookingId: fullBooking.id,
                    bookingLegId: leg.id,
                    bookingPassengerId: passenger.id,
                    travellerId: fullBooking.travellerId,
                    bookingReference: fullBooking.bookingReference,
                    status: TicketStatus.ISSUED,
                    passengerIndex: passenger.passengerIndex,
                    passengerFirstName: passenger.firstName,
                    passengerLastName: passenger.lastName,
                    maskedNationalId: passenger.maskedNationalId,
                    legIndex: leg.legIndex,
                    tripId: leg.tripId,
                    trainNumber: leg.trainNumber,
                    trainType: leg.trainType,
                    originStationId: leg.originStationId,
                    originStationName: leg.originStationName,
                    destinationStationId: leg.destinationStationId,
                    destinationStationName: leg.destinationStationName,
                    departureDate: leg.departureDate,
                    departureTime: leg.departureTime,
                    arrivalTime: leg.arrivalTime,
                    classCode: leg.classCode,
                    className: leg.className,
                    farePiasters,
                    coachNumber,
                    seatNumber,
                    qrPayload,
                    qrSignature,
                    issuedAt,
                    usedAt: null,
                } as Partial<Ticket> as Ticket);

                const saved = await em.save(Ticket, ticket);
                issuedTickets.push(saved);
            }
        }

        this.logger.log(
            `Issued/verified ${issuedTickets.length} ticket(s) for booking [${fullBooking.id}] (${fullBooking.bookingReference})`,
        );

        return issuedTickets;
    }
}