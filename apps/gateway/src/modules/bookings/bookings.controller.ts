import {
    Body,
    Controller,
    Delete,
    Get,
    Headers,
    Inject,
    OnModuleInit,
    Param,
    Post,
    Req,
    UseGuards,
    UsePipes,
    ValidationPipe,
} from '@nestjs/common';
import { ClientGrpc } from '@nestjs/microservices';
import { lastValueFrom } from 'rxjs';
import { Request } from 'express';
import { Metadata } from '@grpc/grpc-js';
import {
    DEFAULT_LANGUAGE,
    DomainError,
    EnvelopeContext,
    ErrorCode,
    FieldErrorCode,
} from '@app/common';
import { CurrentUser, JwtAuthGuard, JwtPayload } from 'libs/auth/src';
import { BookableGuard } from '../../common/guards/bookable.guard';
import {
    AcceptTermsDto,
    BookingParamsDto,
    CreateDraftBookingDto,
} from './dtos/booking.dto';
import { BookingGrpcService } from './interfaces/booking-grpc.interface';

@Controller('bookings')
@UseGuards(JwtAuthGuard, BookableGuard)
@UsePipes(
    new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
    }),
)
export class BookingsController implements OnModuleInit {
    private bookingService!: BookingGrpcService;

    constructor(@Inject('BOOKING_PACKAGE') private readonly client: ClientGrpc) { }

    onModuleInit() {
        this.bookingService = this.client.getService<BookingGrpcService>('BookingService');
    }

    private getContext(req: Request): EnvelopeContext {
        return (
            ((req as any).envelopeContext as EnvelopeContext | undefined) ?? {
                correlationId: '',
                language: DEFAULT_LANGUAGE,
            }
        );
    }

    private extractUserId(user?: JwtPayload & { userId?: string }): string {
        return user?.sub || user?.userId || '';
    }

    private buildMetadata(ctx: EnvelopeContext): Metadata {
        const metadata = new Metadata();
        if (ctx.correlationId) metadata.set('x-correlation-id', ctx.correlationId);
        if (ctx.language) metadata.set('accept-language', ctx.language);
        return metadata;
    }

    @Post()
    createDraftBooking(
        @Headers('idempotency-key') idempotencyKey: string,
        @Body() dto: CreateDraftBookingDto,
        @CurrentUser() user: JwtPayload,
        @Req() req: Request,
    ) {
        if (!idempotencyKey?.trim()) {
            throw new DomainError(ErrorCode.VALIDATION_FAILED, {
                field: 'Idempotency-Key',
                fieldCode: FieldErrorCode.FIELD_REQUIRED,
            });
        }

        const ctx = this.getContext(req);
        return lastValueFrom(
            this.bookingService.createDraftBooking(
                {
                    traveller_id: this.extractUserId(user),
                    idempotency_key: idempotencyKey.trim(),
                    saved_passenger_ids: dto.savedPassengerIds,
                    legs: dto.legs.map((l) => ({
                        trip_id: l.tripId,
                        origin_station_id: l.originStationId,
                        destination_station_id: l.destinationStationId,
                        class_code: l.classCode,
                    })),
                    language: ctx.language || DEFAULT_LANGUAGE,
                    correlation_id: ctx.correlationId || '',
                },
                this.buildMetadata(ctx),
            ),
        );
    }

    @Get(':bookingId')
    getBooking(
        @Param() params: BookingParamsDto,
        @CurrentUser() user: JwtPayload,
        @Req() req: Request,
    ) {
        const ctx = this.getContext(req);
        return lastValueFrom(
            this.bookingService.getBooking(
                {
                    booking_id: params.bookingId,
                    traveller_id: this.extractUserId(user),
                    language: ctx.language || DEFAULT_LANGUAGE,
                    correlation_id: ctx.correlationId || '',
                },
                this.buildMetadata(ctx),
            ),
        );
    }

    @Post(':bookingId/accept-terms')
    acceptTerms(
        @Param() params: BookingParamsDto,
        @Body() dto: AcceptTermsDto,
        @CurrentUser() user: JwtPayload,
        @Req() req: Request,
    ) {
        const ctx = this.getContext(req);
        const forwardedFor = req.headers['x-forwarded-for'];
        const ipAddress = Array.isArray(forwardedFor)
            ? forwardedFor[0]
            : forwardedFor?.split(',')[0]?.trim() || req.ip || '';

        return lastValueFrom(
            this.bookingService.acceptTerms(
                {
                    booking_id: params.bookingId,
                    traveller_id: this.extractUserId(user),
                    terms_version: dto.termsVersion || 'v1.0',
                    ip_address: ipAddress,
                    user_agent: req.headers['user-agent'] || '',
                    correlation_id: ctx.correlationId || '',
                },
                this.buildMetadata(ctx),
            ),
        );
    }

    @Post(':bookingId/confirm-payment')
    confirmPayment(
        @Param() params: BookingParamsDto,
        @Headers('idempotency-key') idempotencyKey: string,
        @Body()
        body: {
            savedCardId?: string;
            saved_card_id?: string;
        },
        @CurrentUser() user: JwtPayload,
        @Req() req: Request,
    ) {
        if (!idempotencyKey?.trim()) {
            throw new DomainError(ErrorCode.VALIDATION_FAILED, {
                field: 'Idempotency-Key',
                fieldCode: FieldErrorCode.FIELD_REQUIRED,
            });
        }

        const savedCardId = (body?.savedCardId ?? body?.saved_card_id ?? '').trim();
        if (!savedCardId) {
            throw new DomainError(ErrorCode.VALIDATION_FAILED, {
                field: 'savedCardId',
                fieldCode: FieldErrorCode.FIELD_REQUIRED,
            });
        }

        const ctx = this.getContext(req);
        return lastValueFrom(
            this.bookingService.confirmPayment(
                {
                    booking_id: params.bookingId,
                    traveller_id: this.extractUserId(user),
                    saved_card_id: savedCardId,
                    idempotency_key: idempotencyKey.trim(),
                    language: ctx.language || DEFAULT_LANGUAGE,
                    correlation_id: ctx.correlationId || '',
                },
                this.buildMetadata(ctx),
            ),
        );
    }

    @Delete(':bookingId')
    abandonBooking(
        @Param() params: BookingParamsDto,
        @CurrentUser() user: JwtPayload,
        @Req() req: Request,
    ) {
        const ctx = this.getContext(req);
        return lastValueFrom(
            this.bookingService.abandonBooking(
                {
                    booking_id: params.bookingId,
                    traveller_id: this.extractUserId(user),
                    correlation_id: ctx.correlationId || '',
                },
                this.buildMetadata(ctx),
            ),
        );
    }

    @Post('tickets/:ticketId/cancellation/preview')
    previewTicketCancellation(
        @Param('ticketId') ticketId: string,
        @CurrentUser() user: JwtPayload,
        @Req() req: Request,
    ) {
        const ctx = this.getContext(req);
        return lastValueFrom(
            this.bookingService.previewTicketCancellation(
                {
                    ticket_id: ticketId,
                    traveller_id: this.extractUserId(user),
                    language: ctx.language || DEFAULT_LANGUAGE,
                    correlation_id: ctx.correlationId || '',
                },
                this.buildMetadata(ctx),
            ),
        );
    }

    @Post('tickets/:ticketId/cancellation/confirm')
    confirmTicketCancellation(
        @Param('ticketId') ticketId: string,
        @Headers('idempotency-key') idempotencyKey: string,
        @Body()
        body: {
            acceptedOutcomeToken?: string;
            accepted_outcome_token?: string;
        },
        @CurrentUser() user: JwtPayload,
        @Req() req: Request,
    ) {
        if (!idempotencyKey?.trim()) {
            throw new DomainError(ErrorCode.VALIDATION_FAILED, {
                field: 'Idempotency-Key',
                fieldCode: FieldErrorCode.FIELD_REQUIRED,
            });
        }

        const acceptedOutcomeToken =
            body?.acceptedOutcomeToken ?? body?.accepted_outcome_token ?? '';

        if (!acceptedOutcomeToken.trim()) {
            throw new DomainError(ErrorCode.VALIDATION_FAILED, {
                field: 'acceptedOutcomeToken',
                fieldCode: FieldErrorCode.FIELD_REQUIRED,
            });
        }

        const ctx = this.getContext(req);
        return lastValueFrom(
            this.bookingService.confirmTicketCancellation(
                {
                    ticket_id: ticketId,
                    traveller_id: this.extractUserId(user),
                    accepted_outcome_token: acceptedOutcomeToken.trim(),
                    idempotency_key: idempotencyKey.trim(),
                    language: ctx.language || DEFAULT_LANGUAGE,
                    correlation_id: ctx.correlationId || '',
                },
                this.buildMetadata(ctx),
            ),
        );
    }
}