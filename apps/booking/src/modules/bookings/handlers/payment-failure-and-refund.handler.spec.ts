import { Logger } from '@nestjs/common';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { Ticket, TicketRefundStatus, TicketStatus } from '../entities/ticket.entity';
import { BookingSagaOrchestratorHelper } from '../helpers/booking-saga-orchestrator.helper';
import { PaymentFailureAndRefundHandler } from './payment-failure-refund.handler';

describe('PaymentFailureAndRefundHandler', () => {
    let handler: PaymentFailureAndRefundHandler;
    let dataSourceMock: { transaction: jest.Mock };
    let entityManagerMock: { getRepository: jest.Mock };
    let ticketRepoMock: { update: jest.Mock };
    let sagaOrchestratorMock: { compensateAndCancel: jest.Mock };

    const buildBooking = (overrides: Partial<Booking> = {}): Booking =>
        ({
            id: 'booking-1',
            status: BookingStatus.AWAITING_PAYMENT,
            expiresAt: new Date(Date.now() + 10 * 60 * 1000),
            ...overrides,
        }) as Booking;

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

        ticketRepoMock = {
            update: jest.fn().mockResolvedValue({ affected: 1 }),
        };

        entityManagerMock = {
            getRepository: jest.fn().mockReturnValue(ticketRepoMock),
        };

        dataSourceMock = {
            transaction: jest.fn().mockImplementation(async (arg1: any, arg2?: any) => {
                const cb = typeof arg1 === 'function' ? arg1 : arg2;
                return cb(entityManagerMock as unknown as EntityManager);
            }),
        };

        sagaOrchestratorMock = {
            compensateAndCancel: jest.fn().mockResolvedValue(undefined),
        };

        handler = new PaymentFailureAndRefundHandler(
            dataSourceMock as unknown as DataSource,
            sagaOrchestratorMock as unknown as BookingSagaOrchestratorHelper,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    describe('handlePaymentFailed', () => {
        it('should ignore booking when status is already CONFIRMED or CANCELLED', async () => {
            const confirmedBooking = buildBooking({ status: BookingStatus.CONFIRMED });
            const cancelledBooking = buildBooking({ status: BookingStatus.CANCELLED });

            await handler.handlePaymentFailed(confirmedBooking, { reason: 'DECLINED' });
            await handler.handlePaymentFailed(cancelledBooking, { reason: 'DECLINED' });

            expect(sagaOrchestratorMock.compensateAndCancel).not.toHaveBeenCalled();
        });

        it('should keep hold live for retry when booking is AWAITING_PAYMENT and still live', async () => {
            const warnSpy = jest.spyOn(Logger.prototype, 'warn');
            const booking = buildBooking({
                status: BookingStatus.AWAITING_PAYMENT,
                expiresAt: new Date(Date.now() + 5 * 60 * 1000),
            });

            await handler.handlePaymentFailed(booking, { reason: 'Your card has insufficient funds.' });

            expect(sagaOrchestratorMock.compensateAndCancel).not.toHaveBeenCalled();
            expect(warnSpy).toHaveBeenCalledWith(
                expect.stringContaining('keeping hold live for retry'),
            );
        });

        it('should default reason to DECLINED in log when keeping hold live and reason is missing', async () => {
            const warnSpy = jest.spyOn(Logger.prototype, 'warn');
            const booking = buildBooking({
                status: BookingStatus.AWAITING_PAYMENT,
                expiresAt: null,
            });

            await handler.handlePaymentFailed(booking, {});

            expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('reason=DECLINED'));
            expect(sagaOrchestratorMock.compensateAndCancel).not.toHaveBeenCalled();
        });

        it('should compensate and cancel when booking is expired', async () => {
            const logSpy = jest.spyOn(Logger.prototype, 'log');
            const expiredBooking = buildBooking({
                status: BookingStatus.AWAITING_PAYMENT,
                expiresAt: new Date(Date.now() - 60 * 1000),
            });

            await handler.handlePaymentFailed(expiredBooking, { reason: 'Card expired' });

            expect(sagaOrchestratorMock.compensateAndCancel).toHaveBeenCalledWith(
                expiredBooking,
                'PAYMENT_FAILED: Card expired',
                BookingStatus.CANCELLED,
            );
            expect(logSpy).toHaveBeenCalledWith(
                `Booking [${expiredBooking.id}] cancelled after payment failure`,
            );
        });

        it('should compensate and cancel with PAYMENT_FAILED when booking is not AWAITING_PAYMENT and has no reason', async () => {
            const draftBooking = buildBooking({
                status: BookingStatus.DRAFT,
                expiresAt: new Date(Date.now() + 5 * 60 * 1000),
            });

            await handler.handlePaymentFailed(draftBooking, {});

            expect(sagaOrchestratorMock.compensateAndCancel).toHaveBeenCalledWith(
                draftBooking,
                'PAYMENT_FAILED',
                BookingStatus.CANCELLED,
            );
        });
    });

    describe('handlePaymentCancelled', () => {
        it('should do nothing if booking is already CONFIRMED or CANCELLED', async () => {
            await handler.handlePaymentCancelled(buildBooking({ status: BookingStatus.CONFIRMED }));
            await handler.handlePaymentCancelled(buildBooking({ status: BookingStatus.CANCELLED }));

            expect(sagaOrchestratorMock.compensateAndCancel).not.toHaveBeenCalled();
        });

        it('should compensate and cancel active booking with PAYMENT_CANCELLED', async () => {
            const logSpy = jest.spyOn(Logger.prototype, 'log');
            const booking = buildBooking({ status: BookingStatus.AWAITING_PAYMENT });

            await handler.handlePaymentCancelled(booking);

            expect(sagaOrchestratorMock.compensateAndCancel).toHaveBeenCalledWith(
                booking,
                'PAYMENT_CANCELLED',
                BookingStatus.CANCELLED,
            );
            expect(logSpy).toHaveBeenCalledWith(
                `Booking [${booking.id}] cancelled due to payment cancellation`,
            );
        });
    });

    describe('handleRefundCompleted', () => {
        it('should update specific ticket by ticketId including refundAmountPiasters and Cairo date', async () => {
            const logSpy = jest.spyOn(Logger.prototype, 'log');
            const booking = buildBooking({ id: 'booking-42' });

            await handler.handleRefundCompleted(booking, {
                ticketId: 'ticket-99',
                amountPiasters: 12840,
                occurredAt: '2026-12-02T12:00:00.000Z',
            });

            expect(dataSourceMock.transaction).toHaveBeenCalledTimes(1);
            expect(entityManagerMock.getRepository).toHaveBeenCalledWith(Ticket);
            expect(ticketRepoMock.update).toHaveBeenCalledWith(
                { id: 'ticket-99' },
                {
                    refundStatus: TicketRefundStatus.REFUNDED,
                    refundDateCairo: '2026-12-02',
                    refundDelayCode: null,
                    refundAmountPiasters: 12840,
                },
            );
            expect(logSpy).toHaveBeenCalledWith(
                'Updated ticket refund status to REFUNDED (2026-12-02) for booking [booking-42]',
            );
        });

        it('should update cancelled tickets by bookingId when ticketId is not provided', async () => {
            const booking = buildBooking({ id: 'booking-77' });

            await handler.handleRefundCompleted(booking, {
                occurredAt: 'invalid-date-string',
            });

            expect(ticketRepoMock.update).toHaveBeenCalledWith(
                { bookingId: 'booking-77', status: TicketStatus.CANCELLED },
                expect.objectContaining({
                    refundStatus: TicketRefundStatus.REFUNDED,
                    refundDelayCode: null,
                }),
            );
            const secondArg = ticketRepoMock.update.mock.calls[0][1] as Partial<Ticket>;
            expect(secondArg.refundAmountPiasters).toBeUndefined();
            expect(secondArg.refundDateCairo).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        });
    });

    describe('handleRefundFailed', () => {
        it('should mark specific ticket refund PENDING with trimmed and truncated failureReason', async () => {
            const warnSpy = jest.spyOn(Logger.prototype, 'warn');
            const booking = buildBooking({ id: 'booking-55' });
            const longReason = `  ${'X'.repeat(80)}  `;

            await handler.handleRefundFailed(booking, {
                ticketId: 'ticket-10',
                failureReason: longReason,
            });

            const expectedCode = 'X'.repeat(64);
            expect(ticketRepoMock.update).toHaveBeenCalledWith(
                { id: 'ticket-10' },
                {
                    refundStatus: TicketRefundStatus.PENDING,
                    refundDateCairo: 'Pending',
                    refundDelayCode: expectedCode,
                },
            );
            expect(warnSpy).toHaveBeenCalledWith(
                `Marked ticket refund status PENDING with delayCode [${expectedCode}] for booking [booking-55]`,
            );
        });

        it('should default delayCode to REFUND_FAILED and update by bookingId when ticketId is missing', async () => {
            const booking = buildBooking({ id: 'booking-88' });

            await handler.handleRefundFailed(booking, { failureReason: '   ' });

            expect(ticketRepoMock.update).toHaveBeenCalledWith(
                { bookingId: 'booking-88', status: TicketStatus.CANCELLED },
                {
                    refundStatus: TicketRefundStatus.PENDING,
                    refundDateCairo: 'Pending',
                    refundDelayCode: 'REFUND_FAILED',
                },
            );
        });
    });
});