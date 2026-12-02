import {
    Body,
    Controller,
    Get,
    Inject,
    OnModuleInit,
    Param,
    ParseUUIDPipe,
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
    EnvelopeContext,
} from '@app/common';
import { CurrentUser, JwtAuthGuard, JwtPayload } from 'libs/auth/src';
import { BookableGuard } from '../../common/guards/bookable.guard';
import { BookingGrpcService } from '../bookings/interfaces/booking-grpc.interface';

@Controller('tickets')
@UseGuards(JwtAuthGuard, BookableGuard)
@UsePipes(
    new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
    }),
)
export class TicketsController implements OnModuleInit {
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

    @Get('me')
    getMyTickets(
        @CurrentUser() user: JwtPayload,
        @Req() req: Request,
    ) {
        const ctx = this.getContext(req);
        return lastValueFrom(
            this.bookingService.getTravellerTickets(
                {
                    traveller_id: this.extractUserId(user),
                    correlation_id: ctx.correlationId || '',
                },
                this.buildMetadata(ctx),
            ),
        );
    }

    @Get('booking/:bookingId')
    getBookingTickets(
        @Param('bookingId', new ParseUUIDPipe()) bookingId: string,
        @CurrentUser() user: JwtPayload,
        @Req() req: Request,
    ) {
        const ctx = this.getContext(req);
        return lastValueFrom(
            this.bookingService.getBookingTickets(
                {
                    booking_id: bookingId,
                    traveller_id: this.extractUserId(user),
                    correlation_id: ctx.correlationId || '',
                },
                this.buildMetadata(ctx),
            ),
        );
    }

    @Post('verify-qr')
    verifyTicketQr(
        @Body()
        body: {
            qrPayloadJson?: string;
            qrSignature?: string;
            ticketNumber?: string;
        },
        @Req() req: Request,
    ) {
        const ctx = this.getContext(req);
        return lastValueFrom(
            this.bookingService.verifyTicketQr(
                {
                    qr_payload_json: body.qrPayloadJson ?? '',
                    qr_signature: body.qrSignature ?? '',
                    ticket_number: body.ticketNumber ?? '',
                    correlation_id: ctx.correlationId || '',
                },
                this.buildMetadata(ctx),
            ),
        );
    }
}