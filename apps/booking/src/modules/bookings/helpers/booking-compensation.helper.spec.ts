import { Logger } from '@nestjs/common';
import { ClientGrpc } from '@nestjs/microservices';
import { DataSource, EntityManager } from 'typeorm';
import { of, throwError } from 'rxjs';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { BookingOutboxHelper } from './booking-outbox.helper';
import { BookingCompensationHelper } from './booking-compensation.helper';

describe('BookingCompensationHelper', () => {
    let helper: BookingCompensationHelper;
    let dataSourceMock: { transaction: jest.Mock };
    let entityManagerMock: { update: jest.Mock };
    let inventoryServiceMock: { ReleaseHold: jest.Mock };
    let paymentServiceMock: { CancelPayment: jest.Mock };
    let inventoryClientMock: { getService: jest.Mock };
    let paymentClientMock: { getService: jest.Mock };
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
            status: BookingStatus.AWAITING_PAYMENT,
            ...overrides,
        }) as Booking;

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

        inventoryServiceMock = {
            ReleaseHold: jest.fn().mockReturnValue(of({ released: true })),
        };

        paymentServiceMock = {
            CancelPayment: jest.fn().mockReturnValue(of({ status: 'CANCELLED', already_captured: false })),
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

        outboxHelperMock = {
            enqueueEvent: jest.fn().mockResolvedValue(undefined),
        };

        helper = new BookingCompensationHelper(
            dataSourceMock as unknown as DataSource,
            inventoryClientMock as unknown as ClientGrpc,
            paymentClientMock as unknown as ClientGrpc,
            outboxHelperMock as unknown as BookingOutboxHelper,
        );

        helper.onModuleInit();
    });

    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    describe('onModuleInit', () => {
        it('should initialize InventoryService and PaymentService gRPC clients', () => {
            expect(inventoryClientMock.getService).toHaveBeenCalledWith('InventoryService');
            expect(paymentClientMock.getService).toHaveBeenCalledWith('PaymentService');
        });
    });

    describe('compensateAndCancel', () => {
        it('should release hold, cancel payment, update booking to CANCELLED, and enqueue booking.cancelled', async () => {
            const booking = buildBooking();

            const result = await helper.compensateAndCancel(booking, 'PAYMENT_CANCELLED');

            expect(result).toEqual({ seatsReleased: true, lateCaptureDetected: false });
            expect(inventoryServiceMock.ReleaseHold).toHaveBeenCalledWith({
                hold_id: 'hold-1',
                traveller_id: 'traveller-1',
                reason: 'PAYMENT_CANCELLED',
            });
            expect(paymentServiceMock.CancelPayment).toHaveBeenCalledWith({
                booking_id: 'booking-1',
                payment_id: 'pay-1',
                idempotency_key: 'cancel:booking-1',
                reason: 'PAYMENT_CANCELLED',
            });
            expect(entityManagerMock.update).toHaveBeenCalledWith(
                Booking,
                { id: 'booking-1' },
                { status: BookingStatus.CANCELLED },
            );
            expect(outboxHelperMock.enqueueEvent).toHaveBeenCalledWith(
                entityManagerMock,
                {
                    eventType: 'booking.cancelled',
                    aggregateId: 'booking-1',
                    payload: {
                        bookingId: 'booking-1',
                        bookingReference: 'ENR-12345678',
                        travellerId: 'traveller-1',
                        holdId: 'hold-1',
                        paymentId: 'pay-1',
                        reason: 'PAYMENT_CANCELLED',
                    },
                },
            );
        });

        it('should set status to EXPIRED and enqueue booking.expired when targetStatus is EXPIRED', async () => {
            const booking = buildBooking({ holdId: undefined, paymentId: undefined });

            const result = await helper.compensateAndCancel(
                booking,
                'HOLD_EXPIRED',
                BookingStatus.EXPIRED,
            );

            expect(result).toEqual({ seatsReleased: true, lateCaptureDetected: false });
            expect(inventoryServiceMock.ReleaseHold).not.toHaveBeenCalled();
            expect(paymentServiceMock.CancelPayment).not.toHaveBeenCalled();
            expect(entityManagerMock.update).toHaveBeenCalledWith(
                Booking,
                { id: 'booking-1' },
                { status: BookingStatus.EXPIRED },
            );
            expect(outboxHelperMock.enqueueEvent).toHaveBeenCalledWith(
                entityManagerMock,
                expect.objectContaining({
                    eventType: 'booking.expired',
                    aggregateId: 'booking-1',
                }),
            );
        });

        it('should set status to ABANDONED with abandonedAt and enqueue booking.abandoned when targetStatus is ABANDONED', async () => {
            const booking = buildBooking();

            const result = await helper.compensateAndCancel(
                booking,
                'ABANDONED_FLOW',
                BookingStatus.ABANDONED,
            );

            expect(result).toEqual({ seatsReleased: true, lateCaptureDetected: false });
            expect(entityManagerMock.update).toHaveBeenCalledWith(
                Booking,
                { id: 'booking-1' },
                expect.objectContaining({
                    status: BookingStatus.ABANDONED,
                    abandonedAt: expect.any(Date),
                }),
            );
            expect(outboxHelperMock.enqueueEvent).toHaveBeenCalledWith(
                entityManagerMock,
                expect.objectContaining({
                    eventType: 'booking.abandoned',
                }),
            );
        });

        it('should handle ReleaseHold and CancelPayment errors gracefully without aborting transaction', async () => {
            const warnSpy = jest.spyOn(Logger.prototype, 'warn');
            inventoryServiceMock.ReleaseHold.mockReturnValueOnce(
                throwError(() => new Error('gRPC inventory down')),
            );
            paymentServiceMock.CancelPayment.mockReturnValueOnce(
                throwError(() => new Error('gRPC payment timeout')),
            );

            const booking = buildBooking();
            const result = await helper.compensateAndCancel(booking, 'PAYMENT_FAILED');

            expect(result).toEqual({ seatsReleased: false, lateCaptureDetected: false });
            expect(warnSpy).toHaveBeenCalledTimes(2);
            expect(entityManagerMock.update).toHaveBeenCalledWith(
                Booking,
                { id: 'booking-1' },
                { status: BookingStatus.CANCELLED },
            );
            expect(outboxHelperMock.enqueueEvent).toHaveBeenCalledWith(
                entityManagerMock,
                expect.objectContaining({ eventType: 'booking.cancelled' }),
            );
        });

        it('should transition to LATE_PAYMENT_REVIEW and enqueue booking.late_payment.review when payment is already captured', async () => {
            const capturedAt = '2026-12-02T14:00:00.000Z';
            paymentServiceMock.CancelPayment.mockReturnValueOnce(
                of({
                    already_captured: true,
                    status: 'ALREADY_CAPTURED',
                    captured_at: capturedAt,
                }),
            );

            const booking = buildBooking();
            const result = await helper.compensateAndCancel(booking, 'EXPIRED_AFTER_CAPTURE');

            expect(result).toEqual({ seatsReleased: true, lateCaptureDetected: true });
            expect(entityManagerMock.update).toHaveBeenCalledWith(
                Booking,
                { id: 'booking-1' },
                {
                    status: BookingStatus.LATE_PAYMENT_REVIEW,
                    latePaymentDetectedAt: new Date(capturedAt),
                },
            );
            expect(outboxHelperMock.enqueueEvent).toHaveBeenCalledWith(
                entityManagerMock,
                {
                    eventType: 'booking.late_payment.review',
                    aggregateId: 'booking-1',
                    payload: {
                        bookingId: 'booking-1',
                        bookingReference: 'ENR-12345678',
                        travellerId: 'traveller-1',
                        paymentId: 'pay-1',
                        amountPiasters: 12840,
                        currency: 'EGP',
                        detectedAt: capturedAt,
                        rule: 'BR-36',
                    },
                },
            );
        });
    });
});