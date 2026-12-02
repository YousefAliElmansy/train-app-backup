import { Controller, UseFilters } from '@nestjs/common';
import { GrpcMethod } from '@nestjs/microservices';
import { Metadata } from '@grpc/grpc-js';
import { HoldsService } from './holds.service';
import { GlobalRpcExceptionFilter } from '../../common/filters/rpc-exception.filter';


@UseFilters(GlobalRpcExceptionFilter)
@Controller()
export class HoldsController {
    constructor(private readonly holdsService: HoldsService) { }

    private extractCorrelationId(metadata?: Metadata): string | undefined {
        return metadata?.get('x-correlation-id')?.[0]?.toString();
    }

    @GrpcMethod('InventoryService', 'CreateHold')
    async createHold(data: any, metadata?: Metadata) {
        const res = await this.holdsService.createHold({
            travellerId: data.traveller_id ?? data.travellerId,
            idempotencyKey: data.idempotency_key ?? data.idempotencyKey,
            passengers: (data.passengers ?? []).map((p: any) => ({
                nationalId: p.national_id ?? p.nationalId,
                seatNo: p.seat_no ?? p.seatNo,
                coachNo: p.coach_no ?? p.coachNo,
            })),
            legs: (data.legs ?? []).map((l: any) => ({
                tripId: l.trip_id ?? l.tripId,
                originStationId: l.origin_station_id ?? l.originStationId,
                destinationStationId: l.destination_station_id ?? l.destinationStationId,
                classCode: l.class_code ?? l.classCode,
                seatNo: l.seat_no ?? l.seatNo,
                coachNo: l.coach_no ?? l.coachNo,
            })),
            correlationId: this.extractCorrelationId(metadata),
        });

        return {
            hold_id: res.holdId,
            status: res.status,
            server_now: res.serverNow,
            expires_at: res.expiresAt,
            legs: res.legs.map((leg) => ({
                trip_id: leg.tripId,
                origin_station_id: leg.originStationId,
                destination_station_id: leg.destinationStationId,
                from_seq: leg.fromSeq,
                to_seq: leg.toSeq,
                tier: leg.tier,
                split_notice: leg.splitNotice
                    ? {
                        code: leg.splitNotice.code,
                        message_ar: leg.splitNotice.messageAr,
                        message_en: leg.splitNotice.messageEn,
                    }
                    : null,
                seats: leg.seats.map((s) => ({
                    passenger_index: s.passengerIndex,
                    passenger_masked: s.passengerMasked,
                    seat_id: s.seatId,
                    coach_no: s.coachNo,
                    seat_no: s.seatNo,
                    class_code: s.classCode,
                })),
            })),
        };
    }

    @GrpcMethod('InventoryService', 'ExtendHold')
    async extendHold(data: any) {
        const res = await this.holdsService.extendHold({
            holdId: data.hold_id ?? data.holdId,
            travellerId: data.traveller_id ?? data.travellerId,
        });

        return {
            hold_id: res.holdId,
            status: res.status,
            extended: res.extended,
            server_now: res.serverNow,
            expires_at: res.expiresAt,
        };
    }

    @GrpcMethod('InventoryService', 'ReleaseHold')
    async releaseHold(data: any, metadata?: Metadata) {
        const res = await this.holdsService.releaseHold({
            holdId: data.hold_id ?? data.holdId,
            travellerId: data.traveller_id ?? data.travellerId,
            reason: data.reason,
            correlationId: this.extractCorrelationId(metadata),
        });

        return {
            hold_id: res.holdId,
            status: res.status,
            released: res.released,
        };
    }


    @GrpcMethod('InventoryService', 'ConfirmHold')
    async confirmHold(data: any, metadata?: Metadata) {
        const res = await this.holdsService.confirmHold({
            holdId: data.hold_id ?? data.holdId,
            travellerId: data.traveller_id ?? data.travellerId,
            bookingId: data.booking_id ?? data.bookingId,
            correlationId: this.extractCorrelationId(metadata),
        });

        return {
            hold_id: res.holdId,
            status: res.status,
            confirmed: res.confirmed,
        };
    }
}