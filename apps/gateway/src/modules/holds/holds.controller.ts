import {
    Body,
    Controller,
    Delete,
    Headers,
    Inject,
    OnModuleInit,
    Param,
    Post,
    Req,
    UseGuards,
} from '@nestjs/common';
import { ClientGrpc } from '@nestjs/microservices';
import { lastValueFrom } from 'rxjs';
import { Request } from 'express';
import { Metadata } from '@grpc/grpc-js';
import { DEFAULT_LANGUAGE, DomainError, EnvelopeContext, ErrorCode, FieldErrorCode } from '@app/common';
import { CurrentUser, JwtAuthGuard, JwtPayload } from 'libs/auth/src';
import { BookableGuard } from '../../common/guards/bookable.guard';
import { CreateHoldDto, HoldParamsDto } from './dtos/create-hold.dto';
import { InventoryGrpcService } from './interfaces/inventory-grpc.interface';

@Controller('holds')
@UseGuards(JwtAuthGuard, BookableGuard)
export class HoldsController implements OnModuleInit {
    private inventoryService!: InventoryGrpcService;

    constructor(@Inject('INVENTORY_PACKAGE') private readonly client: ClientGrpc) { }

    onModuleInit() {
        this.inventoryService =
            this.client.getService<InventoryGrpcService>('InventoryService');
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
    createHold(
        @Headers('idempotency-key') idempotencyKey: string,
        @Body() dto: CreateHoldDto,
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
            this.inventoryService.createHold(
                {
                    traveller_id: this.extractUserId(user),
                    idempotency_key: idempotencyKey.trim(),
                    passengers: dto.passengers.map((p) => ({
                        national_id: p.nationalId,
                        passenger_id: p.passengerId ?? '',
                    })),
                    legs: dto.legs.map((l) => ({
                        trip_id: l.tripId,
                        origin_station_id: l.originStationId,
                        destination_station_id: l.destinationStationId,
                        class_code: l.classCode,
                    })),
                },
                this.buildMetadata(ctx),
            ),
        );
    }

    @Post(':holdId/extend')
    extendHold(
        @Param() params: HoldParamsDto,
        @CurrentUser() user: JwtPayload,
        @Req() req: Request,
    ) {
        const ctx = this.getContext(req);
        return lastValueFrom(
            this.inventoryService.extendHold(
                {
                    hold_id: params.holdId,
                    traveller_id: this.extractUserId(user),
                },
                this.buildMetadata(ctx),
            ),
        );
    }

    @Delete(':holdId')
    releaseHold(
        @Param() params: HoldParamsDto,
        @CurrentUser() user: JwtPayload,
        @Req() req: Request,
    ) {
        const ctx = this.getContext(req);
        return lastValueFrom(
            this.inventoryService.releaseHold(
                {
                    hold_id: params.holdId,
                    traveller_id: this.extractUserId(user),
                    reason: 'MANUAL_RELEASE',
                },
                this.buildMetadata(ctx),
            ),
        );
    }
}