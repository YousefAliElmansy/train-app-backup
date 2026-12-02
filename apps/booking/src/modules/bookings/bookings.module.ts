import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OutboxEvent, OutboxModule } from 'libs/outbox/src';
import { Booking } from './entities/booking.entity';
import { BookingPassenger } from './entities/booking-passenger.entity';
import { BookingLeg } from './entities/booking-leg.entity';
import { BookingSeatAssignment } from './entities/booking-seat-assignment.entity';
import { BookingSagaStep } from './entities/booking-saga-step.entity';
import { Ticket } from './entities/ticket.entity';
import { BookingClientsModule } from '../../clients/booking-clients.module';
import { PassengerCryptoHelper } from './helpers/passenger-crypto.helper';
import { BookingMapperHelper } from './helpers/booking-mapper.helper';
import { BookingDraftPersistenceHelper } from './helpers/booking-draft-persistence.helper';
import { BookingSagaOrchestratorHelper } from './helpers/booking-saga-orchestrator.helper';
import { TicketIssuanceHelper } from './helpers/ticket-issuance.helper';
import { BookingOutboxHelper } from './helpers/booking-outbox.helper';
import { CreateDraftBookingUseCase } from './use-cases/create-draft-booking.use-case';
import { GetBookingUseCase } from './use-cases/get-booking.use-case';
import { AcceptTermsUseCase } from './use-cases/accept-terms.use-case';
import { AbandonBookingUseCase } from './use-cases/abandon-booking.use-case';
import { ConfirmPaymentUseCase } from './use-cases/confirm-payment.use-case';
import { BookingsService } from './bookings.service';
import { BookingsController } from './bookings.controller';
import { BookingOutboxProcessor } from './processors/booking-outbox.processor';
import { BookingExpirationProcessor } from './processors/booking-expiration.processor';
import { BookingRecoveryProcessor } from './processors/booking-recovery.processor';
import { PaymentEventsConsumer } from './processors/payment-events.consumer';
import { VerifyTicketQrUseCase } from './use-cases/verify-ticket-qr.use-case';
import { GetTravellerTicketsUseCase } from './use-cases/get-traveller-tickets.use-case';
import { GetBookingTicketsUseCase } from './use-cases/get-booking-tickets.use-case';
import { PreviewTicketCancellationUseCase } from './use-cases/preview-ticket-cancellation.use-case';
import { ConfirmTicketCancellationUseCase } from './use-cases/confirm-ticket-cancellation.use-case';
import { BookingLegPersistenceHelper } from './helpers/booking-leg-persistence.helper';
import { BookingSagaStepHelper } from './helpers/booking-saga-step.helper';
import { BookingCompensationHelper } from './helpers/booking-compensation.helper';
import { LatePaymentCaptureHelper } from './helpers/late-payment-capture.helper';
import { TripSnapshotHelper } from './helpers/trip-snapshot.helper';
import { PaymentCaptureHandler } from './handlers/payment-capture.handler';
import { PaymentFailureAndRefundHandler } from './handlers/payment-failure-refund.handler';

@Module({
    imports: [
        OutboxModule,
        TypeOrmModule.forFeature([
            Booking,
            BookingPassenger,
            BookingLeg,
            BookingSeatAssignment,
            BookingSagaStep,
            Ticket,
            OutboxEvent,
        ]),
        BookingClientsModule,
    ],
    controllers: [BookingsController],
    providers: [
        PassengerCryptoHelper,
        BookingMapperHelper,
        BookingDraftPersistenceHelper,
        BookingSagaOrchestratorHelper,
        TicketIssuanceHelper,
        BookingOutboxHelper,
        BookingLegPersistenceHelper,
        BookingSagaStepHelper,
        BookingCompensationHelper,
        LatePaymentCaptureHelper,
        TripSnapshotHelper,
        CreateDraftBookingUseCase,
        GetBookingUseCase,
        AcceptTermsUseCase,
        AbandonBookingUseCase,
        ConfirmPaymentUseCase,
        PreviewTicketCancellationUseCase,
        ConfirmTicketCancellationUseCase,
        BookingOutboxProcessor,
        BookingRecoveryProcessor,
        BookingExpirationProcessor,
        BookingsService,
        PaymentEventsConsumer,
        VerifyTicketQrUseCase,
        GetTravellerTicketsUseCase,
        GetBookingTicketsUseCase,
        PaymentCaptureHandler,
        PaymentFailureAndRefundHandler,
    ],
    exports: [
        BookingsService,
        TicketIssuanceHelper,
        PreviewTicketCancellationUseCase,
        ConfirmTicketCancellationUseCase,
    ],
})
export class BookingsModule { }