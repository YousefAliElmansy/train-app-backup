import { Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { BookingSagaOrchestratorHelper } from '../helpers/booking-saga-orchestrator.helper';
import { BookingExpirationProcessor } from './booking-expiration.processor';

describe('BookingExpirationProcessor', () => {
    let processor: BookingExpirationProcessor;
    let queryBuilderMock: {
        where: jest.Mock;
        andWhere: jest.Mock;
        limit: jest.Mock;
        getMany: jest.Mock;
    };
    let dataSourceMock: { createQueryBuilder: jest.Mock };
    let sagaOrchestratorMock: { compensateAndCancel: jest.Mock };

    const buildBooking = (overrides: Partial<Booking> = {}): Booking =>
        ({
            id: 'booking-1',
            status: BookingStatus.AWAITING_PAYMENT,
            paymentId: 'pay-1',
            expiresAt: new Date(Date.now() - 60 * 1000),
            ...overrides,
        }) as Booking;

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

        queryBuilderMock = {
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            limit: jest.fn().mockReturnThis(),
            getMany: jest.fn().mockResolvedValue([]),
        };

        dataSourceMock = {
            createQueryBuilder: jest.fn().mockReturnValue(queryBuilderMock),
        };

        sagaOrchestratorMock = {
            compensateAndCancel: jest.fn().mockResolvedValue({
                seatsReleased: true,
                lateCaptureDetected: false,
            }),
        };

        processor = new BookingExpirationProcessor(
            dataSourceMock as unknown as DataSource,
            sagaOrchestratorMock as unknown as BookingSagaOrchestratorHelper,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('processExpiredBookings', () => {
        it('should query DRAFT and AWAITING_PAYMENT expired bookings up to 25 and compensate them', async () => {
            const logSpy = jest.spyOn(Logger.prototype, 'log');
            const booking1 = buildBooking({ id: 'b-1', status: BookingStatus.DRAFT });
            const booking2 = buildBooking({ id: 'b-2', status: BookingStatus.AWAITING_PAYMENT });
            queryBuilderMock.getMany.mockResolvedValueOnce([booking1, booking2]);

            await processor.processExpiredBookings();

            expect(dataSourceMock.createQueryBuilder).toHaveBeenCalledWith(Booking, 'b');
            expect(queryBuilderMock.where).toHaveBeenCalledWith('b.status IN (:...statuses)', {
                statuses: [BookingStatus.DRAFT, BookingStatus.AWAITING_PAYMENT],
            });
            expect(queryBuilderMock.andWhere).toHaveBeenNthCalledWith(
                1,
                'b.expires_at IS NOT NULL',
            );
            expect(queryBuilderMock.andWhere).toHaveBeenNthCalledWith(
                2,
                'b.expires_at <= :now',
                { now: expect.any(Date) },
            );
            expect(queryBuilderMock.limit).toHaveBeenCalledWith(25);

            expect(sagaOrchestratorMock.compensateAndCancel).toHaveBeenCalledTimes(2);
            expect(sagaOrchestratorMock.compensateAndCancel).toHaveBeenNthCalledWith(
                1,
                booking1,
                'HOLD_EXPIRED',
                BookingStatus.EXPIRED,
            );
            expect(sagaOrchestratorMock.compensateAndCancel).toHaveBeenNthCalledWith(
                2,
                booking2,
                'HOLD_EXPIRED',
                BookingStatus.EXPIRED,
            );

            expect(logSpy).toHaveBeenCalledWith(
                '[Expiration] Booking b-1 marked EXPIRED and compensated.',
            );
            expect(logSpy).toHaveBeenCalledWith(
                '[Expiration] Booking b-2 marked EXPIRED and compensated.',
            );
        });

        it('should log a BR-36 warning when compensateAndCancel detects a late payment capture', async () => {
            const warnSpy = jest.spyOn(Logger.prototype, 'warn');
            const lateBooking = buildBooking({ id: 'b-late', paymentId: 'pay-late-1' });
            queryBuilderMock.getMany.mockResolvedValueOnce([lateBooking]);
            sagaOrchestratorMock.compensateAndCancel.mockResolvedValueOnce({
                seatsReleased: true,
                lateCaptureDetected: true,
            });

            await processor.processExpiredBookings();

            expect(warnSpy).toHaveBeenCalledWith(
                '[BR-36] Booking b-late moved to LATE_PAYMENT_REVIEW (payment=pay-late-1)',
            );
        });

        it('should skip overlapping execution when already running and release lock in finally block', async () => {
            let resolveQuery!: (value: Booking[]) => void;
            queryBuilderMock.getMany.mockReturnValueOnce(
                new Promise<Booking[]>((resolve) => {
                    resolveQuery = resolve;
                }),
            );

            const firstRun = processor.processExpiredBookings();
            const secondRun = processor.processExpiredBookings();

            expect(dataSourceMock.createQueryBuilder).toHaveBeenCalledTimes(1);

            resolveQuery([]);
            await Promise.all([firstRun, secondRun]);

            queryBuilderMock.getMany.mockResolvedValueOnce([]);
            await processor.processExpiredBookings();
            expect(dataSourceMock.createQueryBuilder).toHaveBeenCalledTimes(2);
        });

        it('should release isRunning lock even if query or compensation throws an error', async () => {
            queryBuilderMock.getMany.mockRejectedValueOnce(new Error('DB connection lost'));

            await expect(processor.processExpiredBookings()).rejects.toThrow('DB connection lost');

            queryBuilderMock.getMany.mockResolvedValueOnce([]);
            await expect(processor.processExpiredBookings()).resolves.toBeUndefined();
            expect(dataSourceMock.createQueryBuilder).toHaveBeenCalledTimes(2);
        });
    });
});