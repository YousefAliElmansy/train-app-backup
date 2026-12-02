import {
    Body,
    Controller,
    Get,
    Inject,
    OnModuleInit,
    Param,
    Patch,
    Post,
    Query,
    Req,
    UseGuards,
} from '@nestjs/common';
import { ClientGrpc } from '@nestjs/microservices';
import { lastValueFrom } from 'rxjs';
import { Request } from 'express';
import { Metadata } from '@grpc/grpc-js';
import { EnvelopeContext, DEFAULT_LANGUAGE } from '@app/common';
import {
    CurrentUser,
    JwtAuthGuard,
    JwtPayload,
    Public,
    Roles,
    RolesGuard,
} from 'libs/auth/src';
import { GetStationsQueryDto } from './dtos/get-stations-query.dto';
import { SearchTripsQueryDto } from './dtos/search-trips-query.dto';
import {
    GetTripDetailsParamsDto,
    GetTripDetailsQueryDto,
} from './dtos/get-trip-details.dto';
import { SearchReturnTripsDto } from './dtos/search-return-trips.dto';
import { GetTripStopsDto } from './dtos/get-trip-stops.dto';
import {
    CancelTripDto,
    PublishTripDto,
    UpdateTripFareDto,
} from './dtos/operator-catalog.dto';
import { CatalogGrpcService } from './interfaces/catalog-grpc.interface';

@Controller('catalog')
@UseGuards(JwtAuthGuard, RolesGuard)
export class CatalogController implements OnModuleInit {
    private catalogService!: CatalogGrpcService;

    constructor(@Inject('CATALOG_PACKAGE') private readonly client: ClientGrpc) { }

    onModuleInit() {
        this.catalogService =
            this.client.getService<CatalogGrpcService>('CatalogService');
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
        if (ctx.correlationId) {
            metadata.set('x-correlation-id', ctx.correlationId);
        }
        if (ctx.language) {
            metadata.set('accept-language', ctx.language);
        }
        return metadata;
    }

    // ==================== Public / Passenger Catalog Endpoints ====================

    @Public()
    @Get('stations')
    getStations(@Query() query: GetStationsQueryDto, @Req() req: Request) {
        const ctx = this.getContext(req);
        return lastValueFrom(
            this.catalogService.getStations(
                {
                    query: query.q,
                    language: ctx.language,
                    correlation_id: ctx.correlationId,
                },
                this.buildMetadata(ctx),
            ),
        );
    }

    @Public()
    @Get('trips/search')
    searchTrips(
        @Query() query: SearchTripsQueryDto,
        @CurrentUser() user: JwtPayload,
        @Req() req: Request,
    ) {
        const ctx = this.getContext(req);
        return lastValueFrom(
            this.catalogService.searchTrips(
                {
                    origin_station_id: query.originStationId,
                    destination_station_id: query.destinationStationId,
                    date: query.date,
                    passengers: query.passengers ?? 1,
                    coach_class: query.coachClass,
                    train_type: query.trainType,
                    train_types: query.trainTypes,
                    train_number: query.trainNumber,
                    departure_time_from: query.departureTimeFrom,
                    departure_time_to: query.departureTimeTo,
                    max_price_piasters: query.maxPricePiasters,
                    return_date: query.returnDate,
                    sort_by: query.sortBy ?? 'departure_asc',
                    language: ctx.language,
                    correlation_id: ctx.correlationId,
                    user_id: this.extractUserId(user),
                },
                this.buildMetadata(ctx),
            ),
        );
    }

    @Public()
    @Get('trips/return')
    searchReturnTrips(
        @Query() query: SearchReturnTripsDto,
        @CurrentUser() user: JwtPayload,
        @Req() req: Request,
    ) {
        const ctx = this.getContext(req);
        return lastValueFrom(
            this.catalogService.searchReturnTrips(
                {
                    outbound_trip_id: query.outboundTripId,
                    outbound_origin_station_id: query.outboundOriginStationId,
                    outbound_destination_station_id: query.outboundDestinationStationId,
                    return_date: query.returnDate,
                    passengers: query.passengers ?? 1,
                    coach_class: query.coachClass,
                    train_types: query.trainTypes,
                    departure_time_from: query.departureTimeFrom,
                    departure_time_to: query.departureTimeTo,
                    max_price_piasters: query.maxPricePiasters,
                    sort_by: query.sortBy ?? 'departure_asc',
                    language: ctx.language,
                    correlation_id: ctx.correlationId,
                    user_id: this.extractUserId(user),
                },
                this.buildMetadata(ctx),
            ),
        );
    }

    @Get('trips/recent-searches')
    getRecentSearches(@CurrentUser() user: JwtPayload, @Req() req: Request) {
        const ctx = this.getContext(req);
        return lastValueFrom(
            this.catalogService.getRecentSearches(
                {
                    user_id: this.extractUserId(user),
                    language: ctx.language,
                    correlation_id: ctx.correlationId,
                },
                this.buildMetadata(ctx),
            ),
        );
    }

    @Public()
    @Get('trips/:tripId/stops')
    getTripStops(
        @Param() params: GetTripDetailsParamsDto,
        @Query() query: GetTripStopsDto,
        @Req() req: Request,
    ) {
        const ctx = this.getContext(req);
        return lastValueFrom(
            this.catalogService.getTripStops(
                {
                    trip_id: params.tripId,
                    origin_station_id: query.originStationId,
                    destination_station_id: query.destinationStationId,
                    language: ctx.language,
                    correlation_id: ctx.correlationId,
                },
                this.buildMetadata(ctx),
            ),
        );
    }

    @Public()
    @Get('trips/:tripId')
    getTripDetails(
        @Param() params: GetTripDetailsParamsDto,
        @Query() query: GetTripDetailsQueryDto,
        @Req() req: Request,
    ) {
        const ctx = this.getContext(req);
        return lastValueFrom(
            this.catalogService.getTripDetails(
                {
                    trip_id: params.tripId,
                    origin_station_id: query.originStationId,
                    destination_station_id: query.destinationStationId,
                    language: ctx.language,
                    correlation_id: ctx.correlationId,
                },
                this.buildMetadata(ctx),
            ),
        );
    }

    // ==================== OPS-1: Operator Operations & Audit ====================

    @Post('operator/trips/publish')
    @Roles('OPERATOR', 'ADMIN')
    publishTrip(
        @Body() dto: PublishTripDto,
        @CurrentUser() user: JwtPayload,
        @Req() req: Request,
    ) {
        const ctx = this.getContext(req);
        return lastValueFrom(
            this.catalogService.publishTrip(
                {
                    schedule_id: dto.scheduleId,
                    service_date: dto.serviceDate,
                    actor_id: this.extractUserId(user),
                    actor_role: user.role,
                    reason: dto.reason || '',
                    correlation_id: ctx.correlationId,
                },
                this.buildMetadata(ctx),
            ),
        );
    }

    @Patch('operator/trips/:tripId/fares')
    @Roles('OPERATOR', 'ADMIN')
    updateTripFare(
        @Param() params: GetTripDetailsParamsDto,
        @Body() dto: UpdateTripFareDto,
        @CurrentUser() user: JwtPayload,
        @Req() req: Request,
    ) {
        const ctx = this.getContext(req);
        return lastValueFrom(
            this.catalogService.updateTripFare(
                {
                    trip_id: params.tripId,
                    coach_class_code: dto.coachClassCode,
                    new_price_piasters: dto.newPricePiasters,
                    actor_id: this.extractUserId(user),
                    actor_role: user.role,
                    reason: dto.reason || '',
                    correlation_id: ctx.correlationId,
                },
                this.buildMetadata(ctx),
            ),
        );
    }

    @Post('operator/trips/:tripId/cancel')
    @Roles('OPERATOR', 'ADMIN')
    cancelTrip(
        @Param() params: GetTripDetailsParamsDto,
        @Body() dto: CancelTripDto,
        @CurrentUser() user: JwtPayload,
        @Req() req: Request,
    ) {
        const ctx = this.getContext(req);
        return lastValueFrom(
            this.catalogService.cancelTrip(
                {
                    trip_id: params.tripId,
                    actor_id: this.extractUserId(user),
                    actor_role: user.role,
                    reason: dto.reason,
                    correlation_id: ctx.correlationId,
                },
                this.buildMetadata(ctx),
            ),
        );
    }

    @Get('operator/audit-logs')
    @Roles('OPERATOR', 'ADMIN')
    getAuditLogs(
        @Query('entityId') entityId: string,
        @Query('limit') limit: string,
        @Req() req: Request,
    ) {
        const ctx = this.getContext(req);
        return lastValueFrom(
            this.catalogService.getAuditLogs(
                {
                    entity_id: entityId || '',
                    limit: limit ? parseInt(limit, 10) : 20,
                    correlation_id: ctx.correlationId,
                },
                this.buildMetadata(ctx),
            ),
        );
    }
}