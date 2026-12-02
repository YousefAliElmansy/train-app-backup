import { Injectable, Logger } from '@nestjs/common';
import { MailerService } from '@nestjs-modules/mailer';

export interface TicketMailItem {
    ticketNumber?: string;
    status?: string;
    passengerIndex?: number;
    passengerName?: string;
    maskedNationalId?: string;
    legIndex?: number;
    trainNumber?: string;
    trainType?: string;
    originStationName?: string;
    destinationStationName?: string;
    departureDate?: string;
    departureTime?: string;
    arrivalTime?: string;
    classCode?: string;
    className?: string;
    farePiasters?: number;
    coachNumber?: string | number | null;
    seatNumber?: string | number | null;
    qrSignature?: string;
    qrPayloadJson?: string;
}

@Injectable()
export class MailService {
    private readonly logger = new Logger(MailService.name);

    constructor(private readonly mailerService: MailerService) { }

    async sendVerificationCode(to: string, firstName: string, code: string): Promise<void> {
        try {
            await this.mailerService.sendMail({
                to,
                subject: 'Your verification code',
                template: './verification',
                context: { firstName, code },
            });
            this.logger.log(`Verification email sent successfully to ${to}`);
        } catch (error) {
            this.logger.error(
                `Failed to send email to ${to}: ${(error as Error).message}`,
                (error as Error).stack,
            );
            throw error;
        }
    }

    async sendResetPasswordCode(to: string, firstName: string, code: string): Promise<void> {
        try {
            await this.mailerService.sendMail({
                to,
                subject: 'Reset your password',
                template: './reset-password',
                context: { firstName, code },
            });
            this.logger.log(`Reset password email sent successfully to ${to}`);
        } catch (error) {
            this.logger.error(
                `Failed to send reset email to ${to}: ${(error as Error).message}`,
                (error as Error).stack,
            );
            throw error;
        }
    }

    async sendBookingConfirmation(params: {
        to: string;
        bookingReference: string;
        bookingId: string;
        amountEgp: string;
        currency?: string;
        tickets?: TicketMailItem[];
    }): Promise<void> {
        const currency = params.currency ?? 'EGP';
        const rawTickets = Array.isArray(params.tickets) ? params.tickets : [];

        const attachments: Array<{
            filename: string;
            content: Buffer;
            cid: string;
        }> = [];

        const formattedTickets = await Promise.all(
            rawTickets.map(async (ticket, idx) => {
                const ticketNumber = ticket.ticketNumber || `TKT-${idx + 1}`;
                const fareEgp =
                    typeof ticket.farePiasters === 'number'
                        ? (ticket.farePiasters / 100).toFixed(2)
                        : null;

                const qrDataString =
                    ticket.qrPayloadJson ||
                    JSON.stringify({
                        ticketNumber,
                        bookingId: params.bookingId,
                        passenger: ticket.passengerName || '',
                        train: ticket.trainNumber || '',
                        coach: ticket.coachNumber ?? '',
                        seat: ticket.seatNumber ?? '',
                        sig: ticket.qrSignature || '',
                    });

                const qrCid = `ticket-qr-${idx + 1}@enr.local`;
                let hasQrImage = false;

                const qrBuffer = await this.tryGenerateQrPngBuffer(qrDataString);
                if (qrBuffer) {
                    attachments.push({
                        filename: `${ticketNumber}.png`,
                        content: qrBuffer,
                        cid: qrCid,
                    });
                    hasQrImage = true;
                }

                return {
                    ...ticket,
                    ticketNumber,
                    fareEgp,
                    coachDisplay:
                        ticket.coachNumber !== undefined &&
                            ticket.coachNumber !== null &&
                            String(ticket.coachNumber).trim() !== ''
                            ? String(ticket.coachNumber)
                            : 'Assigned',
                    seatDisplay:
                        ticket.seatNumber !== undefined &&
                            ticket.seatNumber !== null &&
                            String(ticket.seatNumber).trim() !== ''
                            ? String(ticket.seatNumber)
                            : 'Assigned',
                    qrCid,
                    hasQrImage,
                    qrShortSig: ticket.qrSignature
                        ? `${ticket.qrSignature.slice(0, 16)}...`
                        : '',
                };
            }),
        );

        try {
            await this.mailerService.sendMail({
                to: params.to,
                subject: `ENR Booking & Tickets Confirmed - ${params.bookingReference}`,
                template: './booking-confirmation',
                attachments,
                context: {
                    bookingReference: params.bookingReference,
                    bookingId: params.bookingId,
                    amountEgp: params.amountEgp,
                    currency,
                    tickets: formattedTickets,
                    hasTickets: formattedTickets.length > 0,
                    ticketsCount: formattedTickets.length,
                },
            });
            this.logger.log(
                `Booking confirmation email sent successfully to ${params.to} for ref ${params.bookingReference} (${formattedTickets.length} ticket(s))`,
            );
        } catch (error) {
            this.logger.error(
                `Failed to send booking confirmation email to ${params.to}: ${(error as Error).message}`,
                (error as Error).stack,
            );
            throw error;
        }
    }

    private async tryGenerateQrPngBuffer(data: string): Promise<Buffer | null> {
        try {
            // Dynamic import so notification compiles cleanly even if `qrcode` isn't installed yet
            const qrcodeModule: any = await import('qrcode');
            const qrLib = qrcodeModule?.default ?? qrcodeModule;
            if (typeof qrLib?.toBuffer === 'function') {
                return await qrLib.toBuffer(data, {
                    type: 'png',
                    width: 140,
                    margin: 1,
                });
            }
            return null;
        } catch {
            return null;
        }
    }
}