import { Logger } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { createHash } from 'crypto';
import { Repository } from 'typeorm';
import { ErrorCode } from '@app/common';
import { Booking } from '../entities/booking.entity';
import { Ticket, TicketStatus } from '../entities/ticket.entity';
import * as refundPolicy from '../policies/refund.policy';
import {
    buildCancellationOutcomeToken,
    buildCancellationPreviewMessage,
    PreviewTicketCancellationUseCase,
    resolveBoardingInstantUtc,
} from './preview-ticket-cancellation.use-case';

describe('PreviewTicketCancellationUseCase', () => {
    let useCase: PreviewTicketCancellationUseCase;
    let ticketRepoMock: { findOne: jest.Mock };
    let bookingRepoMock: { findOne: jest.Mock };
    let policySpy: jest.SpyInstance;

    const buildTicket = (overrides: Partial<Ticket> = {}): Ticket =>
        ({
            id: 'ticket-1',
            ticketNumber: 'TKT-905-001',
            bookingId: 'booking-1',
            bookingReference: 'ENR-905-001',
            travellerId: 'traveller-1',
            status: TicketStatus.ISSUED,
            farePiasters: 12000,
            departureDate: '2026-12-10',
            departureTime: '10:00',
            ...overrides,
        }) as unknown as Ticket;

    const buildBooking = (overrides: Partial<Booking> = {}): Booking =>
        ({
            id: 'booking-1',
            bookingFeePiasters: 840,
            ...overrides,
        }) as unknown as Booking;

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

        ticketRepoMock = {
            findOne: jest.fn().mockResolvedValue(null),
        };

        bookingRepoMock = {
            findOne: jest.fn().mockResolvedValue(buildBooking()),
        };

        policySpy = jest.spyOn(refundPolicy, 'evaluateCancellationRefundPolicy').mockReturnValue({
            allowed: true,
            outcomeCode: 'FULL_100',
            refundPercent: 100,
            refundAmountPiasters: 12000,
            refusalReason: null,
        } as any);

        useCase = new PreviewTicketCancellationUseCase(
            ticketRepoMock as unknown as Repository<Ticket>,
            bookingRepoMock as unknown as Repository<Booking>,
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

    describe('helper functions', () => {
        it('should build deterministic sha256 outcome token', () => {
            const params = {
                ticketId: 'ticket-1',
                ticketStatus: TicketStatus.ISSUED,
                outcomeCode: 'FULL_100',
                refundPercent: 100,
                refundAmountPiasters: 12000,
                boardingAtIso: '2026-12-10T10:00:00.000Z',
            };
            const expected = createHash('sha256')
                .update('ticket-1|ISSUED|FULL_100|100|12000|2026-12-10T10:00:00.000Z')
                .digest('hex');

            expect(buildCancellationOutcomeToken(params)).toBe(expected);
        });

        it('should resolve boarding instant in UTC from date and HH:mm or HH:mm:ss or ISO string', () => {
            expect(resolveBoardingInstantUtc('2026-12-10', '08:30').toISOString()).toBe(
                '2026-12-10T08:30:00.000Z',
            );
            expect(resolveBoardingInstantUtc('2026-12-10', '08:30:45').toISOString()).toBe(
                '2026-12-10T08:30:45.000Z',
            );
            expect(
                resolveBoardingInstantUtc('2026-12-10T08:30:00.000Z', '08:30').toISOString(),
            ).toBe('2026-12-10T08:30:00.000Z');
        });

        it('should build localized Arabic and English messages for cancellable and non-cancellable states', () => {
            const arAllowed = buildCancellationPreviewMessage({
                lang: 'ar',
                canCancel: true,
                outcomeCode: 'FULL_100',
                refundPercent: 100,
                farePiasters: 12000,
                refundAmountPiasters: 12000,
            });
            expect(arAllowed.message).toContain('120.00');
            expect(arAllowed.message).toContain('100%');

            const enAllowed = buildCancellationPreviewMessage({
                lang: 'en',
                canCancel: true,
                outcomeCode: 'PARTIAL_50',
                refundPercent: 50,
                farePiasters: 12000,
                refundAmountPiasters: 6000,
            });
            expect(enAllowed.message).toContain('60.00 EGP');
            expect(enAllowed.message).toContain('50%');

            const enAlreadyCancelled = buildCancellationPreviewMessage({
                lang: 'en',
                canCancel: false,
                outcomeCode: 'ALREADY_CANCELLED',
                refundPercent: 0,
                farePiasters: 12000,
                refundAmountPiasters: 0,
                refusalCode: ErrorCode.TICKET_ALREADY_CANCELLED,
            });
            expect(enAlreadyCancelled.message).toContain('already cancelled');

            const enDeparted = buildCancellationPreviewMessage({
                lang: 'en',
                canCancel: false,
                outcomeCode: 'REFUSED',
                refundPercent: 0,
                farePiasters: 12000,
                refundAmountPiasters: 0,
                refusalCode: ErrorCode.TRIP_DEPARTED,
            });
            expect(enDeparted.message).toContain('already departed');

            const enUsed = buildCancellationPreviewMessage({
                lang: 'en',
                canCancel: false,
                outcomeCode: 'TICKET_NOT_ELIGIBLE',
                refundPercent: 0,
                farePiasters: 12000,
                refundAmountPiasters: 0,
                refusalCode: ErrorCode.TICKET_ALREADY_USED,
            });
            expect(enUsed.message).toContain('already been used');

            const enClosed = buildCancellationPreviewMessage({
                lang: 'en',
                canCancel: false,
                outcomeCode: 'REFUSED',
                refundPercent: 0,
                farePiasters: 12000,
                refundAmountPiasters: 0,
                refusalCode: ErrorCode.REFUND_NOT_ALLOWED,
            });
            expect(enClosed.message).toContain('less than 2 hours');
        });
    });

    describe('execute', () => {
        it('should throw INVALID_ARGUMENT when ticketId or travellerId is missing', async () => {
            await expectRpcError(
                () => useCase.execute({ ticketId: '', travellerId: 'traveller-1' }),
                GrpcStatus.INVALID_ARGUMENT,
                ErrorCode.VALIDATION_FAILED,
            );
            await expectRpcError(
                () => useCase.execute({ ticketId: 'ticket-1', travellerId: '' }),
                GrpcStatus.INVALID_ARGUMENT,
                ErrorCode.VALIDATION_FAILED,
            );
        });

        it('should throw NOT_FOUND when ticket is not found for traveller', async () => {
            ticketRepoMock.findOne.mockResolvedValueOnce(null);

            await expectRpcError(
                () =>
                    useCase.execute({
                        ticketId: 'missing-ticket',
                        travellerId: 'traveller-1',
                    }),
                GrpcStatus.NOT_FOUND,
                ErrorCode.TICKET_NOT_FOUND,
            );
        });

        it('should return ALREADY_CANCELLED preview when ticket is already CANCELLED', async () => {
            ticketRepoMock.findOne.mockResolvedValueOnce(
                buildTicket({ status: TicketStatus.CANCELLED }),
            );
            bookingRepoMock.findOne.mockResolvedValueOnce(buildBooking({ bookingFeePiasters: 500 }));

            const result = await useCase.execute({
                ticketId: 'ticket-1',
                travellerId: 'traveller-1',
                language: 'en',
            });

            expect(result).toMatchObject({
                canCancel: false,
                outcomeCode: 'ALREADY_CANCELLED',
                refundPercent: 0,
                ticketFarePiasters: 12000,
                refundAmountPiasters: 0,
                bookingFeePiasters: 500,
                boardingAt: '2026-12-10T10:00:00.000Z',
                refusalCode: ErrorCode.TICKET_ALREADY_CANCELLED,
            });
            expect(result.outcomeToken).toHaveLength(64);
            expect(policySpy).not.toHaveBeenCalled();
        });

        it('should return TICKET_NOT_ELIGIBLE preview for USED or invalid non-ISSUED tickets', async () => {
            ticketRepoMock.findOne.mockResolvedValueOnce(buildTicket({ status: TicketStatus.USED }));

            const usedResult = await useCase.execute({
                ticketId: 'ticket-1',
                travellerId: 'traveller-1',
                language: 'ar',
            });

            expect(usedResult).toMatchObject({
                canCancel: false,
                outcomeCode: 'TICKET_NOT_ELIGIBLE',
                refundPercent: 0,
                refundAmountPiasters: 0,
                refusalCode: ErrorCode.TICKET_ALREADY_USED,
            });

            ticketRepoMock.findOne.mockResolvedValueOnce(
                buildTicket({ status: TicketStatus.EXPIRED as TicketStatus }),
            );

            const invalidResult = await useCase.execute({
                ticketId: 'ticket-1',
                travellerId: 'traveller-1',
                language: 'en',
            });

            expect(invalidResult).toMatchObject({
                canCancel: false,
                outcomeCode: 'TICKET_NOT_ELIGIBLE',
                refusalCode: ErrorCode.TICKET_INVALID,
            });
        });

        it('should evaluate refund policy for ISSUED ticket and return cancellable preview with token', async () => {
            const now = new Date('2026-12-08T10:00:00.000Z');
            ticketRepoMock.findOne.mockResolvedValueOnce(buildTicket());
            bookingRepoMock.findOne.mockResolvedValueOnce(buildBooking({ bookingFeePiasters: 840 }));

            const result = await useCase.execute({
                ticketId: 'ticket-1',
                travellerId: 'traveller-1',
                language: 'en',
                now,
            });

            expect(policySpy).toHaveBeenCalledWith({
                farePiasters: 12000,
                boardingAt: new Date('2026-12-10T10:00:00.000Z'),
                now,
                delayMinutes: 0,
                tripCancelled: false,
            });
            expect(result).toEqual({
                canCancel: true,
                outcomeCode: 'FULL_100',
                refundPercent: 100,
                ticketFarePiasters: 12000,
                refundAmountPiasters: 12000,
                bookingFeePiasters: 840,
                boardingAt: '2026-12-10T10:00:00.000Z',
                outcomeToken: buildCancellationOutcomeToken({
                    ticketId: 'ticket-1',
                    ticketStatus: TicketStatus.ISSUED,
                    outcomeCode: 'FULL_100',
                    refundPercent: 100,
                    refundAmountPiasters: 12000,
                    boardingAtIso: '2026-12-10T10:00:00.000Z',
                }),
                refusalCode: '',
                message:
                    'You will get back 120.00 EGP (100% of 120.00 EGP). The booking fee is not refundable.',
                nextStepHint:
                    'Confirm to cancel only this ticket while keeping your other passengers and legs intact.',
            });
        });

        it('should set refusalCode to TRIP_DEPARTED or REFUND_NOT_ALLOWED when policy disallows cancellation', async () => {
            ticketRepoMock.findOne.mockResolvedValueOnce(buildTicket());
            policySpy.mockReturnValueOnce({
                allowed: false,
                outcomeCode: 'REFUSED',
                refundPercent: 0,
                refundAmountPiasters: 0,
                refusalReason: 'ALREADY_DEPARTED',
            } as any);

            const departedRes = await useCase.execute({
                ticketId: 'ticket-1',
                travellerId: 'traveller-1',
                language: 'en',
            });
            expect(departedRes.canCancel).toBe(false);
            expect(departedRes.refusalCode).toBe(ErrorCode.TRIP_DEPARTED);

            ticketRepoMock.findOne.mockResolvedValueOnce(buildTicket());
            policySpy.mockReturnValueOnce({
                allowed: false,
                outcomeCode: 'REFUSED',
                refundPercent: 0,
                refundAmountPiasters: 0,
                refusalReason: 'WINDOW_CLOSED',
            } as any);

            const closedRes = await useCase.execute({
                ticketId: 'ticket-1',
                travellerId: 'traveller-1',
                language: 'ar',
            });
            expect(closedRes.canCancel).toBe(false);
            expect(closedRes.refusalCode).toBe(ErrorCode.REFUND_NOT_ALLOWED);
        });
    });
});