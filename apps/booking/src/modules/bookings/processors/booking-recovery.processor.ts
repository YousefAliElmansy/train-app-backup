import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ClientGrpc } from '@nestjs/microservices';
import { DataSource } from 'typeorm';
import { firstValueFrom, timeout } from 'rxjs';
import { CATALOG_CLIENT } from '../../../clients/booking-clients.module';
import { Booking, BookingStatus } from '../entities/booking.entity';
import { BookingPassenger } from '../entities/booking-passenger.entity';
import { BookingSagaStep, SagaStepStatus } from '../entities/booking-saga-step.entity';
import { PassengerCryptoHelper } from '../helpers/passenger-crypto.helper';
import { BookingSagaOrchestratorHelper } from '../helpers/booking-saga-orchestrator.helper';
import { FeeCalculatorUtil } from '../../../common/utils/fee-calculator.util';

@Injectable()
export class BookingRecoveryProcessor implements OnModuleInit {
    private readonly logger = new Logger(BookingRecoveryProcessor.name);
    private catalogService: any;
    private isRunning = false;

    constructor(
        private readonly dataSource: DataSource,
        @Inject(CATALOG_CLIENT) private readonly catalogClient: ClientGrpc,
        private readonly passengerCrypto: PassengerCryptoHelper,
        private readonly sagaOrchestrator: BookingSagaOrchestratorHelper,
    ) { }

    onModuleInit() {
        this.catalogService = this.catalogClient.getService('CatalogService');
    }

    @Cron('*/5 * * * * *')
    async recoverStuckBookings(): Promise<void> {
        if (this.isRunning) {
            return;
        }
        this.isRunning = true;

        try {
            const stuckCutoff = new Date(Date.now() - 20_000);
            const now = new Date();

            const candidates = await this.dataSource.transaction(async (em) => {
                const rows = await em
                    .createQueryBuilder(Booking, 'b')
                    .setLock('pessimistic_write')
                    .setOnLocked('skip_locked')
                    .where('b.status IN (:...statuses)', {
                        statuses: [
                            BookingStatus.DRAFT_INITIATED,
                            BookingStatus.PRICE_LOCKED,
                            BookingStatus.SEATS_HELD,
                            BookingStatus.TERMS_ACCEPTED,
                        ],
                    })
                    .andWhere('b.updated_at <= :cutoff', { cutoff: stuckCutoff })
                    .limit(20)
                    .getMany();

                return rows.filter((b) => !b.expiresAt || b.expiresAt > now);
            });

            for (const booking of candidates) {
                try {
                    await this.recoverSingleBooking(booking.id);
                } catch (err) {
                    this.logger.warn(
                        `[Recovery] Failed recovering booking ${booking.id}: ${(err as Error).message}`,
                    );
                    if (this.sagaOrchestrator.isNonRetriableError(err)) {
                        const fresh = await this.dataSource.getRepository(Booking).findOne({
                            where: { id: booking.id },
                        });
                        if (fresh) {
                            await this.sagaOrchestrator.compensateAndCancel(
                                fresh,
                                'RECOVERY_NON_RETRIABLE_ERROR',
                                BookingStatus.CANCELLED,
                            );
                        }
                    }
                }
            }
        } finally {
            this.isRunning = false;
        }
    }

    private async recoverSingleBooking(bookingId: string): Promise<void> {
        const booking = await this.dataSource.getRepository(Booking).findOne({
            where: { id: bookingId },
        });
        if (!booking) return;

        const passengers = await this.dataSource.getRepository(BookingPassenger).find({
            where: { bookingId },
            order: { passengerIndex: 'ASC' },
        });

        const lockPriceStep = await this.dataSource.getRepository(BookingSagaStep).findOne({
            where: { bookingId, stepName: 'LOCK_PRICE' },
        });
        const legsInput: Array<{
            trip_id: string;
            origin_station_id: string;
            destination_station_id: string;
            class_code: string;
        }> = lockPriceStep?.payload?.legs ?? [];
        const language: string = lockPriceStep?.payload?.language ?? 'ar';

        if (
            (booking.status === BookingStatus.DRAFT_INITIATED ||
                booking.status === BookingStatus.PRICE_LOCKED) &&
            legsInput.length > 0 &&
            passengers.length > 0
        ) {
            if (booking.status === BookingStatus.DRAFT_INITIATED) {
                const tripPrices = await Promise.all(
                    legsInput.map(async (leg) => {
                        const details = await firstValueFrom<any>(
                            this.catalogService
                                .GetTripDetails({
                                    trip_id: leg.trip_id,
                                    origin_station_id: leg.origin_station_id,
                                    destination_station_id: leg.destination_station_id,
                                    language,
                                    correlation_id: booking.id,
                                })
                                .pipe(timeout(3000)),
                        );
                        const coach = (details.coaches ?? []).find(
                            (c: any) => c.class_code === leg.class_code,
                        );
                        return Number(coach?.price_piasters ?? 0);
                    }),
                );

                const pricing = FeeCalculatorUtil.calculate(tripPrices, passengers.length);
                await this.dataSource.getRepository(Booking).update(
                    { id: booking.id },
                    {
                        status: BookingStatus.PRICE_LOCKED,
                        currency: pricing.currency,
                        baseFarePiasters: pricing.baseFarePiasters,
                        bookingFeePiasters: pricing.bookingFeePiasters,
                        totalPiasters: pricing.totalPiasters,
                    },
                );
                booking.status = BookingStatus.PRICE_LOCKED;
                booking.totalPiasters = pricing.totalPiasters;
            }

            const holdOutcome = await this.sagaOrchestrator.executeHoldSeatsStep({
                bookingId: booking.id,
                travellerId: booking.travellerId,
                legs: legsInput,
                passengers: passengers.map((p) => ({
                    national_id: this.passengerCrypto.decryptNationalId(p.nationalIdEncrypted),
                    passenger_id: p.savedPassengerId,
                })),
            });

            await this.dataSource.transaction(async (em) => {
                await em.update(
                    Booking,
                    { id: booking.id },
                    {
                        holdId: holdOutcome.hold_id,
                        expiresAt: holdOutcome.expires_at ? new Date(holdOutcome.expires_at) : null,
                        status: BookingStatus.DRAFT,
                    },
                );
                await em.update(
                    BookingSagaStep,
                    { bookingId: booking.id, stepName: 'HOLD_SEATS' },
                    { status: SagaStepStatus.COMPLETED, lastError: null },
                );
            });

            this.logger.log(`[Recovery] Recovered booking ${booking.id} to DRAFT (hold=${holdOutcome.hold_id})`);
            return;
        }

        if (booking.status === BookingStatus.TERMS_ACCEPTED) {
            const payRes = await this.sagaOrchestrator.executeInitiatePaymentStep(booking);
            this.logger.log(
                `[Recovery] Recovered booking ${booking.id} to AWAITING_PAYMENT (payment=${payRes.payment_id})`,
            );
        }
    }
}