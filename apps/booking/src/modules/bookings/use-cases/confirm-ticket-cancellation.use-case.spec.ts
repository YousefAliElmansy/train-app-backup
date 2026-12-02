import { Logger } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { ErrorCode } from '@app/common';
import { Booking, BookingStatus } from '../entities/booking.entity';
import {
    Ticket,
    TicketRefundStatus,
    TicketStatus,
} from '../entities/ticket.entity';
import { BookingOutboxHelper } from '../helpers/booking-outbox.helper';
import {
    CancellationPreviewResult,
    PreviewTicketCancellationUseCase,
} from './preview-ticket-cancellation.use-case';
import { ConfirmTicketCancellationResult, ConfirmTicketCancellationUseCase } from './confirm-ticket-cancellation.use-case';

describe('ConfirmTicketCancellationUseCase', () => {
    let useCase: ConfirmTicketCancellationUseCase;
    let ticketRepoMock: { findOne: jest.Mock };
    let bookingRepoMock: { findOne: jest.Mock };
    let previewUseCaseMock: { execute: jest.Mock };
    let outboxHelperMock: { enqueueEvent: jest.Mock };
    let updateQbMock: {
        update: jest.Mock;
        set: jest.Mock;
        where: jest.Mock;
        andWhere: jest.Mock;
        execute: jest.Mock;
    };
    let txEntityManagerMock: {
        createQueryBuilder: jest.Mock;
        findOne: jest.Mock;
        find: jest.Mock;
        update: jest.Mock;
        query: jest.Mock;
    };
    let dataSourceMock: {
        query: jest.Mock;
        transaction: jest.Mock;
    };

    const buildTicket = (overrides: Partial<Ticket> = {}): Ticket =>
        ({
            id: 'ticket-1',
            ticketNumber: 'TKT-905-001',
            bookingId: 'booking-1',
            bookingReference: 'ENR-905-001',
            travellerId: 'traveller-1',
            status: TicketStatus.ISSUED,
            refundStatus: TicketRefundStatus.NONE,
            refundAmountPiasters: 0,
            refundDateCairo: null,
            farePiasters: 12000,
            feeSharePiasters: 840,
            bookingLegId: 'leg-1',
            tripId: 'trip-905',
            originStationId: 'CAI-RMS',
            destinationStationId: 'ALX-SDG',
            coachNumber: 'C1',
            seatNumber: '14',
            ...overrides,
        }) as unknown as Ticket;

    const buildBooking = (overrides: Partial<Booking> = {}): Booking =>
        ({
            id: 'booking-1',
            status: BookingStatus.CONFIRMED,
            paymentId: 'pay-1',
            providerIntentId: 'pi_test_123',
            currency: 'EGP',
            ...overrides,
        }) as unknown as Booking;

    const buildPreview = (
        overrides: Partial<CancellationPreviewResult> = {},
    ): CancellationPreviewResult =>
        ({
            canCancel: true,
            outcomeCode: 'FULL_100',
            refundPercent: 100,
            refundAmountPiasters: 12000,
            outcomeToken: 'token-valid-100',
            message: 'Eligible for 100% refund.',
            ...overrides,
        }) as unknown as CancellationPreviewResult;

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

        ticketRepoMock = {
            findOne: jest.fn().mockResolvedValue(null),
        };

        bookingRepoMock = {
            findOne: jest.fn().mockResolvedValue(null),
        };

        previewUseCaseMock = {
            execute: jest.fn().mockResolvedValue(buildPreview()),
        };

        outboxHelperMock = {
            enqueueEvent: jest.fn().mockResolvedValue(undefined),
        };

        updateQbMock = {
            update: jest.fn().mockReturnThis(),
            set: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            execute: jest.fn().mockResolvedValue({ affected: 1 }),
        };

        txEntityManagerMock = {
            createQueryBuilder: jest.fn().mockReturnValue(updateQbMock),
            findOne: jest.fn().mockResolvedValue(buildBooking()),
            find: jest.fn().mockResolvedValue([]),
            update: jest.fn().mockResolvedValue({ affected: 1 }),
            query: jest.fn().mockResolvedValue([]),
        };

        dataSourceMock = {
            query: jest.fn().mockResolvedValue([]),
            transaction: jest.fn().mockImplementation(async (arg1: any, arg2?: any) => {
                const cb = typeof arg1 === 'function' ? arg1 : arg2;
                return cb(txEntityManagerMock as unknown as EntityManager);
            }),
        };

        useCase = new ConfirmTicketCancellationUseCase(
            dataSourceMock as unknown as DataSource,
            ticketRepoMock as unknown as Repository<Ticket>,
            bookingRepoMock as unknown as Repository<Booking>,
            previewUseCaseMock as unknown as PreviewTicketCancellationUseCase,
            outboxHelperMock as unknown as BookingOutboxHelper,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    const expectRpcError = async (
        fn: () => Promise<unknown>,
        expectedGrpc: GrpcStatus,
        expectedCode: ErrorCode,
    ) => {
        let caught: unknown;
        try {
            await fn();
        } catch (err) {
            caught = err;
        }
        expect(caught).toBeInstanceOf(RpcException);
        const errPayload = (caught as RpcException).getError() as {
            code: GrpcStatus;
            message: string;
        };
        expect(errPayload.code).toBe(expectedGrpc);
        expect(JSON.parse(errPayload.message).code).toBe(expectedCode);
    };

    describe('execute', () => {
        it('should throw INVALID_ARGUMENT when required identifiers or idempotencyKey are missing', async () => {
            await expectRpcError(
                () =>
                    useCase.execute({
                        ticketId: '',
                        travellerId: 'traveller-1',
                        acceptedOutcomeToken: 'tok',
                        idempotencyKey: 'idem-1',
                    }),
                GrpcStatus.INVALID_ARGUMENT,
                ErrorCode.VALIDATION_FAILED,
            );

            await expectRpcError(
                () =>
                    useCase.execute({
                        ticketId: 'ticket-1',
                        travellerId: 'traveller-1',
                        acceptedOutcomeToken: 'tok',
                        idempotencyKey: '   ',
                    }),
                GrpcStatus.INVALID_ARGUMENT,
                ErrorCode.VALIDATION_FAILED,
            );
        });

        it('should return cached response immediately when idempotencyKey already exists', async () => {
            const cachedResult: ConfirmTicketCancellationResult = {
                cancelled: true,
                alreadyCancelled: false,
                outcomeChanged: false,
                ticketId: 'ticket-1',
                ticketStatus: TicketStatus.CANCELLED,
                refundStatus: 'In Progress',
                refundDateLabel: 'Pending',
                refundAmountPiasters: 12000,
            };
            dataSourceMock.query.mockResolvedValueOnce([{ response_payload: cachedResult }]);

            const res = await useCase.execute({
                ticketId: 'ticket-1',
                travellerId: 'traveller-1',
                acceptedOutcomeToken: 'token-valid-100',
                idempotencyKey: '  idem-cached  ',
            });

            expect(dataSourceMock.query).toHaveBeenCalledWith(
                `SELECT response_payload FROM cancellation_idempotency_keys WHERE idempotency_key = $1 LIMIT 1`,
                ['idem-cached'],
            );
            expect(res).toEqual(cachedResult);
            expect(ticketRepoMock.findOne).not.toHaveBeenCalled();
        });

        it('should throw NOT_FOUND when ticket does not exist for traveller', async () => {
            ticketRepoMock.findOne.mockResolvedValueOnce(null);

            await expectRpcError(
                () =>
                    useCase.execute({
                        ticketId: 'missing-ticket',
                        travellerId: 'traveller-1',
                        acceptedOutcomeToken: 'token-valid-100',
                        idempotencyKey: 'idem-1',
                    }),
                GrpcStatus.NOT_FOUND,
                ErrorCode.TICKET_NOT_FOUND,
            );
        });

        it('should return alreadyCancelled and persist idempotency when ticket is already CANCELLED', async () => {
            const cancelledTicket = buildTicket({
                status: TicketStatus.CANCELLED,
                refundStatus: TicketRefundStatus.REFUNDED,
                refundDateCairo: '2026-12-01',
                refundAmountPiasters: 6000,
            });
            ticketRepoMock.findOne.mockResolvedValueOnce(cancelledTicket);

            const res = await useCase.execute({
                ticketId: 'ticket-1',
                travellerId: 'traveller-1',
                acceptedOutcomeToken: 'token-valid-100',
                idempotencyKey: 'idem-already-cancelled',
            });

            expect(res).toEqual({
                cancelled: false,
                alreadyCancelled: true,
                outcomeChanged: false,
                ticketId: 'ticket-1',
                ticketStatus: TicketStatus.CANCELLED,
                refundStatus: 'Refunded',
                refundDateLabel: '2026-12-01',
                refundAmountPiasters: 6000,
            });
            expect(dataSourceMock.query).toHaveBeenCalledWith(
                expect.stringContaining('INSERT INTO cancellation_idempotency_keys'),
                ['idem-already-cancelled', 'traveller-1', 'ticket-1', JSON.stringify(res)],
            );
            expect(dataSourceMock.transaction).not.toHaveBeenCalled();
        });

        it('should throw TICKET_ALREADY_USED or TICKET_INVALID when ticket status is not ISSUED', async () => {
            ticketRepoMock.findOne.mockResolvedValueOnce(buildTicket({ status: TicketStatus.USED }));
            await expectRpcError(
                () =>
                    useCase.execute({
                        ticketId: 'ticket-1',
                        travellerId: 'traveller-1',
                        acceptedOutcomeToken: 'token-valid-100',
                        idempotencyKey: 'idem-used',
                    }),
                GrpcStatus.FAILED_PRECONDITION,
                ErrorCode.TICKET_ALREADY_USED,
            );

            ticketRepoMock.findOne.mockResolvedValueOnce(
                buildTicket({ status: TicketStatus.EXPIRED as TicketStatus }),
            );
            await expectRpcError(
                () =>
                    useCase.execute({
                        ticketId: 'ticket-1',
                        travellerId: 'traveller-1',
                        acceptedOutcomeToken: 'token-valid-100',
                        idempotencyKey: 'idem-invalid',
                    }),
                GrpcStatus.FAILED_PRECONDITION,
                ErrorCode.TICKET_INVALID,
            );
        });

        it('should throw TRIP_DEPARTED or CANCELLATION_WINDOW_CLOSED when preview cannot cancel', async () => {
            ticketRepoMock.findOne.mockResolvedValueOnce(buildTicket());
            previewUseCaseMock.execute.mockResolvedValueOnce(
                buildPreview({
                    canCancel: false,
                    refusalCode: ErrorCode.TRIP_DEPARTED,
                    message: 'Train already departed.',
                }),
            );
            await expectRpcError(
                () =>
                    useCase.execute({
                        ticketId: 'ticket-1',
                        travellerId: 'traveller-1',
                        acceptedOutcomeToken: 'token-valid-100',
                        idempotencyKey: 'idem-departed',
                    }),
                GrpcStatus.FAILED_PRECONDITION,
                ErrorCode.TRIP_DEPARTED,
            );

            ticketRepoMock.findOne.mockResolvedValueOnce(buildTicket());
            previewUseCaseMock.execute.mockResolvedValueOnce(
                buildPreview({
                    canCancel: false,
                    refusalCode: ErrorCode.CANCELLATION_WINDOW_CLOSED,
                    message: 'Less than 2 hours before departure.',
                }),
            );
            await expectRpcError(
                () =>
                    useCase.execute({
                        ticketId: 'ticket-1',
                        travellerId: 'traveller-1',
                        acceptedOutcomeToken: 'token-valid-100',
                        idempotencyKey: 'idem-window',
                    }),
                GrpcStatus.FAILED_PRECONDITION,
                ErrorCode.CANCELLATION_WINDOW_CLOSED,
            );
        });

        it('should throw CANCELLATION_OUTCOME_CHANGED when acceptedOutcomeToken does not match current preview', async () => {
            ticketRepoMock.findOne.mockResolvedValueOnce(buildTicket());
            previewUseCaseMock.execute.mockResolvedValueOnce(
                buildPreview({ outcomeToken: 'new-token-50' }),
            );

            await expectRpcError(
                () =>
                    useCase.execute({
                        ticketId: 'ticket-1',
                        travellerId: 'traveller-1',
                        acceptedOutcomeToken: 'stale-token-100',
                        idempotencyKey: 'idem-stale',
                    }),
                GrpcStatus.FAILED_PRECONDITION,
                ErrorCode.CANCELLATION_OUTCOME_CHANGED,
            );
        });

        it('should cancel ticket, mark booking CANCELLED when all tickets are cancelled, enqueue ticket.cancelled outbox event, and persist idempotency', async () => {
            const now = new Date('2026-12-02T14:00:00.000Z');
            const ticket = buildTicket({ farePiasters: 12000 });
            const booking = buildBooking({ status: BookingStatus.CONFIRMED });

            ticketRepoMock.findOne.mockResolvedValueOnce(ticket);
            previewUseCaseMock.execute.mockResolvedValueOnce(
                buildPreview({
                    refundPercent: 100,
                    refundAmountPiasters: 12000,
                    outcomeCode: 'FULL_100',
                    outcomeToken: 'tok-100',
                }),
            );
            txEntityManagerMock.findOne.mockResolvedValueOnce(booking);
            txEntityManagerMock.find.mockResolvedValueOnce([
                buildTicket({ id: 'ticket-1', status: TicketStatus.CANCELLED }),
            ]);

            const result = await useCase.execute({
                ticketId: 'ticket-1',
                travellerId: 'traveller-1',
                acceptedOutcomeToken: 'tok-100',
                idempotencyKey: 'idem-confirm-1',
                correlationId: 'corr-cancel-1',
                now,
            });

            expect(updateQbMock.update).toHaveBeenCalledWith(Ticket);
            expect(updateQbMock.set).toHaveBeenCalledWith({
                status: TicketStatus.CANCELLED,
                cancelledAt: now,
                refundStatus: TicketRefundStatus.PENDING,
                refundAmountPiasters: 12000,
                refundDateCairo: 'Pending',
                refundDelayCode: null,
            });
            expect(updateQbMock.where).toHaveBeenCalledWith('id = :ticketId', {
                ticketId: 'ticket-1',
            });
            expect(updateQbMock.andWhere).toHaveBeenCalledWith('status = :expectedStatus', {
                expectedStatus: TicketStatus.ISSUED,
            });

            expect(txEntityManagerMock.update).toHaveBeenCalledWith(
                Booking,
                { id: 'booking-1' },
                {
                    status: BookingStatus.CANCELLED,
                    cancelledAt: now,
                },
            );

            expect(outboxHelperMock.enqueueEvent).toHaveBeenCalledWith(
                txEntityManagerMock,
                expect.objectContaining({
                    eventType: 'ticket.cancelled',
                    aggregateId: 'booking-1',
                    correlationId: 'corr-cancel-1',
                    payload: expect.objectContaining({
                        ticketId: 'ticket-1',
                        bookingId: 'booking-1',
                        paymentId: 'pay-1',
                        providerIntentId: 'pi_test_123',
                        refundPercent: 100,
                        refundAmountPiasters: 12000,
                        outcomeCode: 'FULL_100',
                        cancelledAt: now.toISOString(),
                    }),
                }),
            );

            expect(result).toEqual({
                cancelled: true,
                alreadyCancelled: false,
                outcomeChanged: false,
                ticketId: 'ticket-1',
                ticketStatus: TicketStatus.CANCELLED,
                refundStatus: 'In Progress',
                refundDateLabel: 'Pending',
                refundAmountPiasters: 12000,
            });

            expect(txEntityManagerMock.query).toHaveBeenCalledWith(
                expect.stringContaining('INSERT INTO cancellation_idempotency_keys'),
                ['idem-confirm-1', 'traveller-1', 'ticket-1', JSON.stringify(result)],
            );
        });

        it('should not cancel parent booking when sibling tickets remain ISSUED, and should handle zero-refund cancellation cleanly', async () => {
            const now = new Date('2026-12-02T14:00:00.000Z');
            const ticket = buildTicket();
            ticketRepoMock.findOne.mockResolvedValueOnce(ticket);
            previewUseCaseMock.execute.mockResolvedValueOnce(
                buildPreview({
                    refundPercent: 0,
                    refundAmountPiasters: 0,
                    outcomeCode: 'REFUSED',
                    outcomeToken: 'tok-0',
                }),
            );
            txEntityManagerMock.findOne.mockResolvedValueOnce(buildBooking());
            txEntityManagerMock.find.mockResolvedValueOnce([
                buildTicket({ id: 'ticket-1', status: TicketStatus.CANCELLED }),
                buildTicket({ id: 'ticket-2', status: TicketStatus.ISSUED }),
            ]);

            const result = await useCase.execute({
                ticketId: 'ticket-1',
                travellerId: 'traveller-1',
                acceptedOutcomeToken: 'tok-0',
                idempotencyKey: 'idem-zero',
                now,
            });

            expect(updateQbMock.set).toHaveBeenCalledWith(
                expect.objectContaining({
                    refundStatus: TicketRefundStatus.NONE,
                    refundAmountPiasters: 0,
                    refundDateCairo: null,
                }),
            );
            expect(txEntityManagerMock.update).not.toHaveBeenCalled();
            expect(result.refundStatus).toBe('None');
            expect(result.refundDateLabel).toBe('N/A');
        });

        it('should return concurrent alreadyCancelled result when conditional ticket update affects 0 rows', async () => {
            ticketRepoMock.findOne.mockResolvedValueOnce(buildTicket());
            previewUseCaseMock.execute.mockResolvedValueOnce(buildPreview({ outcomeToken: 'tok-100' }));
            updateQbMock.execute.mockResolvedValueOnce({ affected: 0 });
            txEntityManagerMock.findOne.mockResolvedValueOnce(
                buildTicket({
                    status: TicketStatus.CANCELLED,
                    refundStatus: TicketRefundStatus.PENDING,
                    refundAmountPiasters: 12000,
                }),
            );

            const result = await useCase.execute({
                ticketId: 'ticket-1',
                travellerId: 'traveller-1',
                acceptedOutcomeToken: 'tok-100',
                idempotencyKey: 'idem-race',
            });

            expect(result).toEqual({
                cancelled: false,
                alreadyCancelled: true,
                outcomeChanged: false,
                ticketId: 'ticket-1',
                ticketStatus: TicketStatus.CANCELLED,
                refundStatus: 'In Progress',
                refundDateLabel: 'Pending',
                refundAmountPiasters: 12000,
            });
            expect(outboxHelperMock.enqueueEvent).not.toHaveBeenCalled();
        });
    });
});