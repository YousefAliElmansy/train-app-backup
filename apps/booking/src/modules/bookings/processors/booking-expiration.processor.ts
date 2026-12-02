import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { BookingSagaOrchestratorHelper } from '../helpers/booking-saga-orchestrator.helper';

@Injectable()
export class BookingExpirationProcessor {
    private readonly logger = new Logger(BookingExpirationProcessor.name);
    private isRunning = false;

    constructor(
        private readonly dataSource: DataSource,
        private readonly sagaOrchestrator: BookingSagaOrchestratorHelper,
    ) { }

    @Cron('*/5 * * * * *')
    async processExpiredBookings(): Promise<void> {
        if (this.isRunning) {
            return;
        }
        this.isRunning = true;

        try {
            const now = new Date();
            const expiredBookings = await this.dataSource
                .createQueryBuilder(Booking, 'b')
                .where('b.status IN (:...statuses)', {
                    statuses: [BookingStatus.DRAFT, BookingStatus.AWAITING_PAYMENT],
                })
                .andWhere('b.expires_at IS NOT NULL')
                .andWhere('b.expires_at <= :now', { now })
                .limit(25)
                .getMany();

            for (const booking of expiredBookings) {
                const result = await this.sagaOrchestrator.compensateAndCancel(
                    booking,
                    'HOLD_EXPIRED',
                    BookingStatus.EXPIRED,
                );
                if (result.lateCaptureDetected) {
                    this.logger.warn(
                        `[BR-36] Booking ${booking.id} moved to LATE_PAYMENT_REVIEW (payment=${booking.paymentId})`,
                    );
                } else {
                    this.logger.log(`[Expiration] Booking ${booking.id} marked EXPIRED and compensated.`);
                }
            }
        } finally {
            this.isRunning = false;
        }
    }
}