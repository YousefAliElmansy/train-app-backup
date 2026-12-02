import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode } from '@app/common';
import { SegmentBounds, SegmentRangeUtil } from '../../../common/utils/segment-range.util';

export interface TripStopRow {
    idx: number;
    station_id: string;
    departs_at: Date | null;
}

@Injectable()
export class SegmentValidator {
    private fail(code: ErrorCode, details?: Record<string, unknown>): never {
        throw new RpcException({
            code: GrpcStatus.INVALID_ARGUMENT,
            message: JSON.stringify({ code, ...details }),
        });
    }

    resolveAndValidate(
        tripId: string,
        stops: TripStopRow[],
        originStationId: string,
        destinationStationId: string,
    ): SegmentBounds & { originDepartsAt: Date | null } {
        if (originStationId === destinationStationId) {
            this.fail(ErrorCode.INVALID_SEGMENT, {
                reason: 'SAME_STATION',
                stationId: originStationId,
            });
        }

        const originStop = stops.find((s) => s.station_id === originStationId);
        if (!originStop) {
            this.fail(ErrorCode.STATION_NOT_FOUND, {
                tripId,
                stationId: originStationId,
            });
        }

        const destStop = stops.find((s) => s.station_id === destinationStationId);
        if (!destStop) {
            this.fail(ErrorCode.STATION_NOT_FOUND, {
                tripId,
                stationId: destinationStationId,
            });
        }

        if (!SegmentRangeUtil.isValid(originStop.idx, destStop.idx, stops.length)) {
            this.fail(ErrorCode.INVALID_SEGMENT, {
                reason: 'DESTINATION_BEFORE_ORIGIN',
                tripId,
                originStationId,
                destinationStationId,
            });
        }

        return {
            fromSeq: originStop.idx,
            toSeq: destStop.idx,
            originDepartsAt: originStop.departs_at,
        };
    }
}