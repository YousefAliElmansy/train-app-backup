import { Logger } from '@nestjs/common';
import { ClientGrpc } from '@nestjs/microservices';
import { DataSource, EntityManager } from 'typeorm';
import { of, throwError } from 'rxjs';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { Ticket } from '../entities/ticket.entity';
import { TicketIssuanceHelper } from './ticket-issuance.helper';
import { BookingOutboxHelper } from './booking-outbox.helper';
import { LatePaymentCaptureHelper } from './late-payment-capture.helper';

describe('LatePaymentCaptureHelper', () => {
    let helper: LatePaymentCaptureHelper;
    let dataSourceMock: { transaction: jest.Mock };
    let entityManagerMock: { update: jest.Mock };
    let inventoryServiceMock: { ReallocateHold: jest.Mock };
    let paymentServiceMock: { RefundPayment: jest.Mock };
    let inventoryClientMock: { getService: jest.Mock };
    let paymentClientMock: { getService: jest.Mock };
    let ticketIssuanceMock: { issueTicketsForBookingInTx: jest.Mock };
    let outboxHelperMock: { enqueueEvent: jest.Mock };

    const buildBooking = (overrides: Partial<Booking> = {}): Booking =>
        ({
            id: 'booking-1',
            bookingReference: 'ENR-12345678',
            travellerId: 'traveller-1',
            holdId: 'hold-1',
            paymentId: 'pay-1',
            totalPiasters: 12840,
            currency: 'EGP',
            status: BookingStatus.EXPIRED,
            latePaymentDetectedAt: undefined,
            ...overrides,
        }) as Booking;

    const buildTicket = (overrides: Partial<Ticket> = {}): Ticket =>
        ({
            id: 'ticket-1',
            ticketNumber: 'TKT-100',
            status: 'ISSUED',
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
            qrSignature: 'sig-1',
            ...overrides,
        }) as unknown as Ticket;

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

        inventoryServiceMock = {
            ReallocateHold: jest.fn().mockReturnValue(of({ allocated: false, seats_changed: false })),
        };

        paymentServiceMock = {
            RefundPayment: jest.fn().mockReturnValue(of({ refunded: true })),
        };

        inventoryClientMock = {
            getService: jest.fn().mockReturnValue(inventoryServiceMock),
        };

        paymentClientMock = {
            getService: jest.fn().mockReturnValue(paymentServiceMock),
        };

        entityManagerMock = {
            update: jest.fn().mockResolvedValue({ affected: 1 }),
        };

        dataSourceMock = {
            transaction: jest.fn().mockImplementation(async (arg1: any, arg2?: any) => {
                const cb = typeof arg1 === 'function' ? arg1 : arg2;
                return cb(entityManagerMock as unknown as EntityManager);
            }),
        };

        ticketIssuanceMock = {
            issueTicketsForBookingInTx: jest.fn().mockResolvedValue([buildTicket()]),
        };

        outboxHelperMock = {
            enqueueEvent: jest.fn().mockResolvedValue(undefined),
        };

        helper = new LatePaymentCaptureHelper(
            dataSourceMock as unknown as DataSource,
            inventoryClientMock as unknown as ClientGrpc,
            paymentClientMock as unknown as ClientGrpc,
            ticketIssuanceMock as unknown as TicketIssuanceHelper,
            outboxHelperMock as unknown as BookingOutboxHelper,
        );

        helper.onModuleInit();
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('handleLatePaymentCapture', () => {
        it('should confirm booking, issue tickets, and enqueue booking.confirmed when ReallocateHold succeeds without seat changes', async () => {
            const detectedAt = new Date('2026-12-02T14:00:00.000Z');
            inventoryServiceMock.ReallocateHold.mockReturnValueOnce(
                of({ allocated: true, seats_changed: false }),
            );

            const booking = buildBooking({ latePaymentDetectedAt: detectedAt });
            await helper.handleLatePaymentCapture(booking);

            expect(inventoryServiceMock.ReallocateHold).toHaveBeenCalledWith({
                hold_id: 'hold-1',
                booking_id: 'booking-1',
                traveller_id: 'traveller-1',
            });
            expect(paymentServiceMock.RefundPayment).not.toHaveBeenCalled();

            expect(entityManagerMock.update).toHaveBeenCalledWith(
                Booking,
                { id: 'booking-1' },
                {
                    status: BookingStatus.CONFIRMED,
                    latePaymentDetectedAt: detectedAt,
                },
            );
            expect(ticketIssuanceMock.issueTicketsForBookingInTx).toHaveBeenCalledWith(
                entityManagerMock,
                'booking-1',
            );
            expect(outboxHelperMock.enqueueEvent).toHaveBeenCalledWith(
                entityManagerMock,
                expect.objectContaining({
                    eventType: 'booking.confirmed',
                    aggregateId: 'booking-1',
                    payload: expect.objectContaining({
                        bookingId: 'booking-1',
                        seatsChanged: false,
                        ticketCount: 1,
                        rule: 'BR-36',
                    }),
                }),
            );
        });

        it('should enqueue booking.seats_changed_after_late_payment when seatsChanged is true', async () => {
            inventoryServiceMock.ReallocateHold.mockReturnValueOnce(
                of({ confirmed: true, seatsChanged: true }),
            );

            const booking = buildBooking();
            await helper.handleLatePaymentCapture(booking);

            expect(outboxHelperMock.enqueueEvent).toHaveBeenCalledWith(
                entityManagerMock,
                expect.objectContaining({
                    eventType: 'booking.seats_changed_after_late_payment',
                    aggregateId: 'booking-1',
                    payload: expect.objectContaining({
                        seatsChanged: true,
                        rule: 'BR-36',
                    }),
                }),
            );
        });

        it('should request full refund, set status to LATE_PAYMENT_REVIEW, and enqueue refund event when seats cannot be reallocated', async () => {
            const booking = buildBooking({ totalPiasters: 12840, paymentId: 'pay-late-1' });
            await helper.handleLatePaymentCapture(booking);

            expect(paymentServiceMock.RefundPayment).toHaveBeenCalledWith({
                booking_id: 'booking-1',
                payment_id: 'pay-late-1',
                amount_piasters: 12840,
                reason: 'BR_36_LATE_PAYMENT_NO_SEATS',
                idempotency_key: 'refund-late:booking-1',
            });

            expect(entityManagerMock.update).toHaveBeenCalledWith(
                Booking,
                { id: 'booking-1' },
                expect.objectContaining({
                    status: BookingStatus.LATE_PAYMENT_REVIEW,
                    latePaymentDetectedAt: expect.any(Date),
                }),
            );

            expect(outboxHelperMock.enqueueEvent).toHaveBeenCalledWith(
                entityManagerMock,
                {
                    eventType: 'booking.late_payment.refund_requested',
                    aggregateId: 'booking-1',
                    payload: {
                        bookingId: 'booking-1',
                        bookingReference: 'ENR-12345678',
                        travellerId: 'traveller-1',
                        paymentId: 'pay-late-1',
                        refundAmountPiasters: 12840,
                        includesBookingFee: true,
                        currency: 'EGP',
                        rule: 'BR-36',
                    },
                },
            );
        });

        it('should fall back gracefully to outbox and LATE_PAYMENT_REVIEW if ReallocateHold and RefundPayment throw errors', async () => {
            const warnSpy = jest.spyOn(Logger.prototype, 'warn');
            inventoryServiceMock.ReallocateHold.mockReturnValueOnce(
                throwError(() => new Error('Reallocate timeout')),
            );
            paymentServiceMock.RefundPayment.mockReturnValueOnce(
                throwError(() => new Error('Refund RPC failed')),
            );

            const booking = buildBooking({ totalPiasters: undefined, paymentId: 'pay-err' });
            await helper.handleLatePaymentCapture(booking);

            expect(warnSpy).toHaveBeenCalled();
            expect(entityManagerMock.update).toHaveBeenCalledWith(
                Booking,
                { id: 'booking-1' },
                expect.objectContaining({
                    status: BookingStatus.LATE_PAYMENT_REVIEW,
                }),
            );
            expect(outboxHelperMock.enqueueEvent).toHaveBeenCalledWith(
                entityManagerMock,
                expect.objectContaining({
                    eventType: 'booking.late_payment.refund_requested',
                    payload: expect.objectContaining({
                        refundAmountPiasters: 0,
                        includesBookingFee: true,
                        rule: 'BR-36',
                    }),
                }),
            );
        });
    });
});