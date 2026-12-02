import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { createHash } from 'crypto';
import { Repository } from 'typeorm';
import { ErrorCode } from '@app/common';
import { Booking } from '../entities/booking.entity';
import { Ticket, TicketStatus } from '../entities/ticket.entity';
import {
    evaluateCancellationRefundPolicy,
    RefundOutcomeCode,
} from '../policies/refund.policy';

export interface CancellationPreviewResult {
    canCancel: boolean;
    outcomeCode: RefundOutcomeCode | 'ALREADY_CANCELLED' | 'TICKET_NOT_ELIGIBLE';
    refundPercent: number;
    ticketFarePiasters: number;
    refundAmountPiasters: number;
    bookingFeePiasters: number;
    boardingAt: string;
    outcomeToken: string;
    refusalCode: string;
    message: string;
    nextStepHint: string;
}

export function buildCancellationOutcomeToken(params: {
    ticketId: string;
    ticketStatus: string;
    outcomeCode: string;
    refundPercent: number;
    refundAmountPiasters: number;
    boardingAtIso: string;
}): string {
    const raw = [
        params.ticketId,
        params.ticketStatus,
        params.outcomeCode,
        params.refundPercent,
        params.refundAmountPiasters,
        params.boardingAtIso,
    ].join('|');
    return createHash('sha256').update(raw).digest('hex');
}

export function resolveBoardingInstantUtc(departureDate: string, departureTime: string): Date {
    const cleanDate = departureDate.trim();
    const cleanTime =
        departureTime.trim().length === 5 ? `${departureTime.trim()}:00` : departureTime.trim();
    const candidate = cleanDate.includes('T')
        ? new Date(cleanDate)
        : new Date(`${cleanDate}T${cleanTime}Z`);

    if (!Number.isNaN(candidate.getTime())) {
        return candidate;
    }
    return new Date(`${cleanDate} ${cleanTime}`);
}

export function buildCancellationPreviewMessage(params: {
    lang: 'ar' | 'en';
    canCancel: boolean;
    outcomeCode: string;
    refundPercent: number;
    farePiasters: number;
    refundAmountPiasters: number;
    refusalCode?: string;
}): { message: string; nextStepHint: string } {
    const isAr = params.lang === 'ar';
    const fareEgp = (params.farePiasters / 100).toFixed(2);
    const refundEgp = (params.refundAmountPiasters / 100).toFixed(2);

    if (params.canCancel) {
        if (isAr) {
            return {
                message: `سيتم استرداد ${refundEgp} جنيه (${params.refundPercent}% من سعر التذكرة ${fareEgp} جنيه). رسوم الحجز غير قابلة للاسترداد.`,
                nextStepHint: 'يمكنك تأكيد إلغاء هذه التذكرة فقط مع بقاء باقي الركاب والرحلات كما هي.',
            };
        }
        return {
            message: `You will get back ${refundEgp} EGP (${params.refundPercent}% of ${fareEgp} EGP). The booking fee is not refundable.`,
            nextStepHint: 'Confirm to cancel only this ticket while keeping your other passengers and legs intact.',
        };
    }

    if (params.refusalCode === ErrorCode.TICKET_ALREADY_CANCELLED) {
        return isAr
            ? {
                message: 'هذه التذكرة ملغاة بالفعل.',
                nextStepHint: 'يمكنك متابعة حالة الاسترداد من قائمة التذاكر الملغاة.',
            }
            : {
                message: 'This ticket is already cancelled.',
                nextStepHint: 'Check the refund progress in your Canceled tickets list.',
            };
    }

    if (params.refusalCode === ErrorCode.TRIP_DEPARTED) {
        return isAr
            ? {
                message: 'تعذر إلغاء التذكرة لأن موعد قيام القطار من محطة الصعود قد فات.',
                nextStepHint: 'يمكنك الاطلاع على تفاصيل الرحلة أو التواصل مع الدعم في حال وجود بلاغ تأخير أو إلغاء للرحلة.',
            }
            : {
                message: 'Cancellation is closed because the train has already departed your boarding station.',
                nextStepHint: 'Review your trip status or contact support if the trip was delayed or cancelled.',
            };
    }

    if (params.refusalCode === ErrorCode.TICKET_ALREADY_USED) {
        return isAr
            ? {
                message: 'لا يمكن إلغاء التذكرة لأنها مستخدمة بالفعل.',
                nextStepHint: 'يمكنك مراجعة سجل التذاكر أو التواصل مع الدعم عند الحاجة.',
            }
            : {
                message: 'This ticket cannot be cancelled because it has already been used.',
                nextStepHint: 'Review your ticket history or contact support if needed.',
            };
    }

    return isAr
        ? {
            message: 'تعذر إلغاء التذكرة؛ فترة الإلغاء مغلقة (أقل من ساعتين قبل موعد الصعود).',
            nextStepHint: 'يمكنك الاحتفاظ بالتذكرة والسفر بها أو مراجعة خيارات الدعم المتاحة.',
        }
        : {
            message: 'Cancellation window closed (less than 2 hours before boarding).',
            nextStepHint: 'You can keep and travel with the ticket or check available support options.',
        };
}

@Injectable()
export class PreviewTicketCancellationUseCase {
    private readonly logger = new Logger(PreviewTicketCancellationUseCase.name);

    constructor(
        @InjectRepository(Ticket)
        private readonly ticketRepo: Repository<Ticket>,
        @InjectRepository(Booking)
        private readonly bookingRepo: Repository<Booking>,
    ) { }

    private fail(code: ErrorCode, grpc: GrpcStatus, message: string): never {
        throw new RpcException({ code: grpc, message: JSON.stringify({ code, message }) });
    }

    async execute(params: {
        ticketId: string;
        travellerId: string;
        language?: string;
        now?: Date;
    }): Promise<CancellationPreviewResult> {
        if (!params.ticketId || !params.travellerId) {
            this.fail(
                ErrorCode.VALIDATION_FAILED,
                GrpcStatus.INVALID_ARGUMENT,
                'Missing ticketId or travellerId.',
            );
        }

        const lang: 'ar' | 'en' = params.language === 'en' ? 'en' : 'ar';
        const now = params.now ?? new Date();

        const ticket = await this.ticketRepo.findOne({
            where: { id: params.ticketId, travellerId: params.travellerId },
        });

        if (!ticket) {
            this.fail(ErrorCode.TICKET_NOT_FOUND, GrpcStatus.NOT_FOUND, 'Ticket not found.');
        }

        const booking = await this.bookingRepo.findOne({ where: { id: ticket.bookingId } });
        const bookingFeePiasters = booking?.bookingFeePiasters ?? 0;

        const boardingInstant = resolveBoardingInstantUtc(
            ticket.departureDate,
            ticket.departureTime,
        );
        const boardingAtIso = boardingInstant.toISOString();

        if (ticket.status === TicketStatus.CANCELLED) {
            const outcomeCode = 'ALREADY_CANCELLED' as const;
            const refusalCode: string = ErrorCode.TICKET_ALREADY_CANCELLED;
            const { message, nextStepHint } = buildCancellationPreviewMessage({
                lang,
                canCancel: false,
                outcomeCode,
                refundPercent: 0,
                farePiasters: ticket.farePiasters,
                refundAmountPiasters: 0,
                refusalCode,
            });

            return {
                canCancel: false,
                outcomeCode,
                refundPercent: 0,
                ticketFarePiasters: ticket.farePiasters,
                refundAmountPiasters: 0,
                bookingFeePiasters,
                boardingAt: boardingAtIso,
                outcomeToken: buildCancellationOutcomeToken({
                    ticketId: ticket.id,
                    ticketStatus: ticket.status,
                    outcomeCode,
                    refundPercent: 0,
                    refundAmountPiasters: 0,
                    boardingAtIso,
                }),
                refusalCode,
                message,
                nextStepHint,
            };
        }

        if (ticket.status !== TicketStatus.ISSUED) {
            const outcomeCode = 'TICKET_NOT_ELIGIBLE' as const;
            const refusalCode: string =
                ticket.status === TicketStatus.USED
                    ? ErrorCode.TICKET_ALREADY_USED
                    : ErrorCode.TICKET_INVALID;
            const { message, nextStepHint } = buildCancellationPreviewMessage({
                lang,
                canCancel: false,
                outcomeCode,
                refundPercent: 0,
                farePiasters: ticket.farePiasters,
                refundAmountPiasters: 0,
                refusalCode,
            });

            return {
                canCancel: false,
                outcomeCode,
                refundPercent: 0,
                ticketFarePiasters: ticket.farePiasters,
                refundAmountPiasters: 0,
                bookingFeePiasters,
                boardingAt: boardingAtIso,
                outcomeToken: buildCancellationOutcomeToken({
                    ticketId: ticket.id,
                    ticketStatus: ticket.status,
                    outcomeCode,
                    refundPercent: 0,
                    refundAmountPiasters: 0,
                    boardingAtIso,
                }),
                refusalCode,
                message,
                nextStepHint,
            };
        }

        const policy = evaluateCancellationRefundPolicy({
            farePiasters: ticket.farePiasters,
            boardingAt: boardingInstant,
            now,
            delayMinutes: 0,
            tripCancelled: false,
        });

        const refusalCode: string = !policy.allowed
            ? policy.refusalReason === 'ALREADY_DEPARTED'
                ? ErrorCode.TRIP_DEPARTED
                : ErrorCode.REFUND_NOT_ALLOWED
            : '';

        const { message, nextStepHint } = buildCancellationPreviewMessage({
            lang,
            canCancel: policy.allowed,
            outcomeCode: policy.outcomeCode,
            refundPercent: policy.refundPercent,
            farePiasters: ticket.farePiasters,
            refundAmountPiasters: policy.refundAmountPiasters,
            refusalCode,
        });

        return {
            canCancel: policy.allowed,
            outcomeCode: policy.outcomeCode,
            refundPercent: policy.refundPercent,
            ticketFarePiasters: ticket.farePiasters,
            refundAmountPiasters: policy.refundAmountPiasters,
            bookingFeePiasters,
            boardingAt: boardingAtIso,
            outcomeToken: buildCancellationOutcomeToken({
                ticketId: ticket.id,
                ticketStatus: ticket.status,
                outcomeCode: policy.outcomeCode,
                refundPercent: policy.refundPercent,
                refundAmountPiasters: policy.refundAmountPiasters,
                boardingAtIso,
            }),
            refusalCode,
            message,
            nextStepHint,
        };
    }
}