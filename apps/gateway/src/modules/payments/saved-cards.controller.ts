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
    ConfirmSavedCardDto,
    SavedCardParamsDto,
    StartCardSetupDto,
} from './dtos/saved-card.dto';
import { PaymentSavedCardsGrpcService } from './interfaces/payment-saved-cards-grpc.interface';

@Controller('payments/cards')
@UseGuards(JwtAuthGuard, BookableGuard)
@UsePipes(
    new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
    }),
)
export class SavedCardsController implements OnModuleInit {
    private paymentService!: PaymentSavedCardsGrpcService;

    constructor(@Inject('PAYMENT_PACKAGE') private readonly client: ClientGrpc) { }

    onModuleInit() {
        this.paymentService =
            this.client.getService<PaymentSavedCardsGrpcService>('PaymentService');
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

    @Get()
    listSavedCards(@CurrentUser() user: JwtPayload, @Req() req: Request) {
        const travellerId = this.extractUserId(user);
        if (!travellerId) {
            throw new DomainError(ErrorCode.AUTH_UNAUTHORIZED);
        }

        const ctx = this.getContext(req);
        return lastValueFrom(
            this.paymentService.listSavedCards(
                { traveller_id: travellerId },
                this.buildMetadata(ctx),
            ),
        );
    }

    @Post('setup')
    startCardSetup(
        @Headers('idempotency-key') idempotencyKey: string | undefined,
        @Body() dto: StartCardSetupDto,
        @CurrentUser() user: JwtPayload,
        @Req() req: Request,
    ) {
        const travellerId = this.extractUserId(user);
        if (!travellerId) {
            throw new DomainError(ErrorCode.AUTH_UNAUTHORIZED);
        }

        const effectiveIdempotencyKey = idempotencyKey?.trim() || dto.idempotencyKey?.trim();
        if (!effectiveIdempotencyKey) {
            throw new DomainError(ErrorCode.VALIDATION_FAILED, {
                field: 'Idempotency-Key',
                fieldCode: FieldErrorCode.FIELD_REQUIRED,
            });
        }

        const ctx = this.getContext(req);
        return lastValueFrom(
            this.paymentService.startCardSetup(
                {
                    traveller_id: travellerId,
                    idempotency_key: effectiveIdempotencyKey,
                },
                this.buildMetadata(ctx),
            ),
        );
    }

    @Post('confirm')
    confirmSavedCard(
        @Body() dto: ConfirmSavedCardDto,
        @CurrentUser() user: JwtPayload,
        @Req() req: Request,
    ) {
        const travellerId = this.extractUserId(user);
        if (!travellerId) {
            throw new DomainError(ErrorCode.AUTH_UNAUTHORIZED);
        }

        const ctx = this.getContext(req);
        return lastValueFrom(
            this.paymentService.confirmSavedCard(
                {
                    setup_intent_id: dto.setupIntentId.trim(),
                    traveller_id: travellerId,
                },
                this.buildMetadata(ctx),
            ),
        );
    }

    @Delete(':cardId')
    deleteSavedCard(
        @Param() params: SavedCardParamsDto,
        @CurrentUser() user: JwtPayload,
        @Req() req: Request,
    ) {
        const travellerId = this.extractUserId(user);
        if (!travellerId) {
            throw new DomainError(ErrorCode.AUTH_UNAUTHORIZED);
        }

        const ctx = this.getContext(req);
        return lastValueFrom(
            this.paymentService.deleteSavedCard(
                {
                    traveller_id: travellerId,
                    card_id: params.cardId,
                },
                this.buildMetadata(ctx),
            ),
        );
    }
}