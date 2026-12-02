import { Logger } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { OutboxEvent, OutboxStatus } from 'libs/outbox/src';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { Ticket } from '../entities/ticket.entity';
import { BookingSagaOrchestratorHelper } from '../helpers/booking-saga-orchestrator.helper';
import { TicketIssuanceHelper } from '../helpers/ticket-issuance.helper';
import { PaymentCaptureHandler } from './payment-capture.handler';

describe('PaymentCaptureHandler', () => {
    let handler: PaymentCaptureHandler;
    let dataSourceMock: { transaction: jest.Mock };
    let entityManagerMock: {
        update: jest.Mock;
        save: jest.Mock;
        create: jest.Mock;
    };
    let sagaOrchestratorMock: {
        handleLatePaymentCapture: jest.Mock;
        confirmHold: jest.Mock;
    };
    let ticketIssuanceMock: { issueTicketsForBookingInTx: jest.Mock };

    const buildBooking = (overrides: Partial<Booking> = {}): Booking =>
        ({
            id: 'booking-1',
            bookingReference: 'ENR-12345678',
            travellerId: 'traveller-1',
            holdId: 'hold-1',
            paymentId: 'pay-default',
            totalPiasters: 12840,
            currency: 'EGP',
            status: BookingStatus.AWAITING_PAYMENT,
            expiresAt: new Date(Date.now() + 10 * 60 * 1000),
            ...overrides,
        }) as Booking;

    const buildTicket = (overrides: Partial<Ticket> = {}): Ticket =>
        ({
            id: 'ticket-1',
            bookingId: 'booking-1',
            ticketNumber: 'TKT-001',
            ...overrides,
        }) as Ticket;

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

        entityManagerMock = {
            update: jest.fn().mockResolvedValue({ affected: 1 }),
            save: jest.fn().mockResolvedValue({}),
            create: jest.fn((_entity, dto) => dto),
        };

        dataSourceMock = {
            transaction: jest.fn().mockImplementation(async (arg1: any, arg2?: any) => {
                const cb = typeof arg1 === 'function' ? arg1 : arg2;
                return cb(entityManagerMock as unknown as EntityManager);
            }),
        };

        sagaOrchestratorMock = {
            handleLatePaymentCapture: jest.fn().mockResolvedValue(undefined),
            confirmHold: jest.fn().mockResolvedValue({ confirmed: true, status: 'CONFIRMED' }),
        };

        ticketIssuanceMock = {
            issueTicketsForBookingInTx: jest.fn().mockResolvedValue([buildTicket()]),
        };

        handler = new PaymentCaptureHandler(
            dataSourceMock as unknown as DataSource,
            sagaOrchestratorMock as unknown as BookingSagaOrchestratorHelper,
            ticketIssuanceMock as unknown as TicketIssuanceHelper,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('handle', () => {
        it('should ensure tickets and enqueue booking.confirmed when booking is already CONFIRMED', async () => {
            const logSpy = jest.spyOn(Logger.prototype, 'log');
            const tickets = [buildTicket({ id: 't-1' }), buildTicket({ id: 't-2' })];
            ticketIssuanceMock.issueTicketsForBookingInTx.mockResolvedValueOnce(tickets);

            const booking = buildBooking({ status: BookingStatus.CONFIRMED });

            await handler.handle(booking, {
                paymentId: 'pay-override',
                amountPiasters: 20000,
                currency: 'EGP',
            });

            expect(sagaOrchestratorMock.confirmHold).not.toHaveBeenCalled();
            expect(sagaOrchestratorMock.handleLatePaymentCapture).not.toHaveBeenCalled();
            expect(entityManagerMock.update).not.toHaveBeenCalled();
            expect(ticketIssuanceMock.issueTicketsForBookingInTx).toHaveBeenCalledWith(
                entityManagerMock,
                'booking-1',
            );
            expect(entityManagerMock.save).toHaveBeenCalledWith(
                OutboxEvent,
                expect.objectContaining({
                    event_type: 'booking.confirmed',
                    destination_exchange: 'enr.events',
                    routing_key: 'booking.confirmed',
                    aggregate_type: 'booking',
                    aggregate_id: 'booking-1',
                    status: OutboxStatus.PENDING,
                    payload: expect.objectContaining({
                        bookingId: 'booking-1',
                        paymentId: 'pay-override',
                        amountPiasters: 20000,
                        ticketCount: 2,
                    }),
                }),
            );
            expect(logSpy).toHaveBeenCalledWith(
                'Booking [booking-1] already CONFIRMED; ensured 2 ticket(s) and enqueued booking.confirmed',
            );
        });

        it('should route to handleLatePaymentCapture when booking is expired by time', async () => {
            const expiredBooking = buildBooking({
                status: BookingStatus.AWAITING_PAYMENT,
                expiresAt: new Date(Date.now() - 60 * 1000),
            });

            await handler.handle(expiredBooking, { paymentId: 'pay-late', amountPiasters: 12840 });

            expect(sagaOrchestratorMock.handleLatePaymentCapture).toHaveBeenCalledWith(
                expect.objectContaining({
                    id: 'booking-1',
                    paymentId: 'pay-late',
                    totalPiasters: 12840,
                }),
            );
            expect(sagaOrchestratorMock.confirmHold).not.toHaveBeenCalled();
            expect(dataSourceMock.transaction).not.toHaveBeenCalled();
        });

        it('should route to handleLatePaymentCapture when booking is in a terminal/expired status', async () => {
            const terminalStatuses = [
                BookingStatus.EXPIRED,
                BookingStatus.ABANDONED,
                BookingStatus.CANCELLED,
                BookingStatus.LATE_PAYMENT_REVIEW,
            ];

            for (const status of terminalStatuses) {
                sagaOrchestratorMock.handleLatePaymentCapture.mockClear();
                const booking = buildBooking({ status });

                await handler.handle(booking, {});

                expect(sagaOrchestratorMock.handleLatePaymentCapture).toHaveBeenCalledTimes(1);
            }
        });

        it('should route to handleLatePaymentCapture when confirmHold returns confirmed: false', async () => {
            const warnSpy = jest.spyOn(Logger.prototype, 'warn');
            sagaOrchestratorMock.confirmHold.mockResolvedValueOnce({
                confirmed: false,
                status: 'EXPIRED',
            });

            const booking = buildBooking({ holdId: 'hold-99' });

            await handler.handle(booking, { paymentId: 'pay-99' });

            expect(warnSpy).toHaveBeenCalledWith(
                'Booking [booking-1] hold [hold-99] not confirmed (status=EXPIRED) -> BR-36 late payment flow',
            );
            expect(sagaOrchestratorMock.handleLatePaymentCapture).toHaveBeenCalledWith(
                expect.objectContaining({
                    id: 'booking-1',
                    paymentId: 'pay-99',
                }),
            );
            expect(dataSourceMock.transaction).not.toHaveBeenCalled();
        });

        it('should confirm hold, update booking to CONFIRMED, issue tickets, and enqueue outbox event on happy path', async () => {
            const logSpy = jest.spyOn(Logger.prototype, 'log');
            const booking = buildBooking({
                status: BookingStatus.AWAITING_PAYMENT,
                holdId: 'hold-1',
                paymentId: undefined,
                totalPiasters: undefined,
                currency: undefined,
            });

            await handler.handle(booking, { paymentId: 'pay-ok' });

            expect(sagaOrchestratorMock.confirmHold).toHaveBeenCalledWith(booking);
            expect(entityManagerMock.update).toHaveBeenCalledWith(
                Booking,
                { id: 'booking-1' },
                { status: BookingStatus.CONFIRMED, paymentId: 'pay-ok' },
            );
            expect(ticketIssuanceMock.issueTicketsForBookingInTx).toHaveBeenCalledWith(
                entityManagerMock,
                'booking-1',
            );
            expect(entityManagerMock.save).toHaveBeenCalledWith(
                OutboxEvent,
                expect.objectContaining({
                    event_type: 'booking.confirmed',
                    payload: expect.objectContaining({
                        bookingId: 'booking-1',
                        paymentId: 'pay-ok',
                        amountPiasters: 0,
                        currency: 'EGP',
                        ticketCount: 1,
                    }),
                }),
            );
            expect(logSpy).toHaveBeenCalledWith(
                'Booking [booking-1] transitioned to CONFIRMED with 1 ticket(s)',
            );
        });

        it('should skip confirmHold if booking has no holdId and still transition to CONFIRMED', async () => {
            const booking = buildBooking({ holdId: undefined });

            await handler.handle(booking, { paymentId: 'pay-no-hold' });

            expect(sagaOrchestratorMock.confirmHold).not.toHaveBeenCalled();
            expect(entityManagerMock.update).toHaveBeenCalledWith(
                Booking,
                { id: 'booking-1' },
                { status: BookingStatus.CONFIRMED, paymentId: 'pay-no-hold' },
            );
        });
    });
});