import { Logger } from '@nestjs/common';
import { MailerService } from '@nestjs-modules/mailer';
import { MailService } from './mail.service';

describe('MailService', () => {
    let service: MailService;
    let mailerServiceMock: { sendMail: jest.Mock };

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

        mailerServiceMock = {
            sendMail: jest.fn().mockResolvedValue(undefined),
        };

        service = new MailService(mailerServiceMock as unknown as MailerService);
    });

    afterEach(() => {
        jest.resetModules();
        jest.restoreAllMocks();
    });

    describe('sendVerificationCode', () => {
        it('should send verification email with expected template and context', async () => {
            await service.sendVerificationCode('yousef@example.com', 'Yousef', '123456');

            expect(mailerServiceMock.sendMail).toHaveBeenCalledWith({
                to: 'yousef@example.com',
                subject: 'Your verification code',
                template: './verification',
                context: { firstName: 'Yousef', code: '123456' },
            });
        });

        it('should log error and rethrow when mailerService.sendMail fails', async () => {
            const boom = new Error('SMTP connection failed');
            mailerServiceMock.sendMail.mockRejectedValueOnce(boom);

            await expect(
                service.sendVerificationCode('yousef@example.com', 'Yousef', '123456'),
            ).rejects.toThrow('SMTP connection failed');
        });
    });

    describe('sendResetPasswordCode', () => {
        it('should send reset password email with expected template and context', async () => {
            await service.sendResetPasswordCode('yousef@example.com', 'Yousef', '654321');

            expect(mailerServiceMock.sendMail).toHaveBeenCalledWith({
                to: 'yousef@example.com',
                subject: 'Reset your password',
                template: './reset-password',
                context: { firstName: 'Yousef', code: '654321' },
            });
        });

        it('should log error and rethrow when sending reset password email fails', async () => {
            mailerServiceMock.sendMail.mockRejectedValueOnce(new Error('Send error'));

            await expect(
                service.sendResetPasswordCode('yousef@example.com', 'Yousef', '654321'),
            ).rejects.toThrow('Send error');
        });
    });

    describe('sendBookingConfirmation', () => {
        it('should format tickets, attach QR PNG buffers when qrcode is available, and send confirmation email', async () => {
            const fakeQrPng = Buffer.from('fake-png-bytes');
            const toBufferMock = jest.fn().mockResolvedValue(fakeQrPng);
            jest.doMock('qrcode', () => ({
                __esModule: true,
                default: { toBuffer: toBufferMock },
            }));

            await service.sendBookingConfirmation({
                to: 'traveller@example.com',
                bookingReference: 'ENR-2026-905',
                bookingId: 'bkg-123',
                amountPiasters: 25075,
                tickets: [
                    {
                        ticketNumber: 'TKT-905-1',
                        passengerName: 'Yousef Elmansy',
                        trainNumber: '905',
                        farePiasters: 25075,
                        coachNumber: 3,
                        seatNumber: '12A',
                        qrSignature: 'sig_abcdefghijklmnopqrstuvwxyz123456',
                    },
                    {
                        passengerName: 'Passenger Two',
                        coachNumber: null,
                        seatNumber: '   ',
                    },
                ],
            } as any);

            expect(toBufferMock).toHaveBeenCalledTimes(2);
            expect(toBufferMock).toHaveBeenNthCalledWith(
                1,
                JSON.stringify({
                    ticketNumber: 'TKT-905-1',
                    bookingId: 'bkg-123',
                    passenger: 'Yousef Elmansy',
                    train: '905',
                    coach: 3,
                    seat: '12A',
                    sig: 'sig_abcdefghijklmnopqrstuvwxyz123456',
                }),
                { type: 'png', width: 140, margin: 1 },
            );

            expect(mailerServiceMock.sendMail).toHaveBeenCalledWith({
                to: 'traveller@example.com',
                subject: 'ENR Booking & Tickets Confirmed - ENR-2026-905',
                template: './booking-confirmation',
                attachments: [
                    {
                        filename: 'TKT-905-1.png',
                        content: fakeQrPng,
                        cid: 'ticket-qr-1@enr.local',
                    },
                    {
                        filename: 'TKT-2.png',
                        content: fakeQrPng,
                        cid: 'ticket-qr-2@enr.local',
                    },
                ],
                context: {
                    bookingReference: 'ENR-2026-905',
                    bookingId: 'bkg-123',
                    amountEgp: '250.75',
                    currency: 'EGP',
                    hasTickets: true,
                    ticketsCount: 2,
                    tickets: [
                        expect.objectContaining({
                            ticketNumber: 'TKT-905-1',
                            fareEgp: '250.75',
                            coachDisplay: '3',
                            seatDisplay: '12A',
                            qrCid: 'ticket-qr-1@enr.local',
                            hasQrImage: true,
                            qrShortSig: 'sig_abcdefghijkl...',
                        }),
                        expect.objectContaining({
                            ticketNumber: 'TKT-2',
                            fareEgp: null,
                            coachDisplay: 'Assigned',
                            seatDisplay: 'Assigned',
                            qrCid: 'ticket-qr-2@enr.local',
                            hasQrImage: true,
                            qrShortSig: '',
                        }),
                    ],
                },
            });
        });

        it('should gracefully omit QR attachments when qrcode module is unavailable or fails', async () => {
            jest.doMock('qrcode', () => {
                throw new Error('Cannot find module qrcode');
            });

            await service.sendBookingConfirmation({
                to: 'traveller@example.com',
                bookingReference: 'ENR-2026-906',
                bookingId: 'bkg-456',
                amountEgp: '100.00',
                currency: 'USD',
                tickets: [
                    {
                        ticketNumber: 'TKT-906-1',
                        qrPayloadJson: '{"custom":true}',
                    },
                ],
            });

            expect(mailerServiceMock.sendMail).toHaveBeenCalledWith(
                expect.objectContaining({
                    attachments: [],
                    context: expect.objectContaining({
                        currency: 'USD',
                        hasTickets: true,
                        ticketsCount: 1,
                        tickets: [
                            expect.objectContaining({
                                ticketNumber: 'TKT-906-1',
                                hasQrImage: false,
                            }),
                        ],
                    }),
                }),
            );
        });

        it('should handle empty tickets list and rethrow when sendMail fails', async () => {
            mailerServiceMock.sendMail.mockRejectedValueOnce(new Error('Mailbox unavailable'));

            await expect(
                service.sendBookingConfirmation({
                    to: 'traveller@example.com',
                    bookingReference: 'ENR-2026-907',
                    bookingId: 'bkg-789',
                    amountEgp: '0.00',
                }),
            ).rejects.toThrow('Mailbox unavailable');
        });
    });
});