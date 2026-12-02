import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource } from 'typeorm';
import { ErrorCode } from '@app/common';
import { HoldsRepository } from '../repositories/holds.repository';
import { HoldOutboxHelper } from '../helpers/hold-outbox.helper';
import { ReleaseHoldInput, ReleaseHoldOutput } from '../types/hold.types';


@Injectable()
export class ReleaseHoldUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly holdsRepo: HoldsRepository,
        private readonly outboxHelper: HoldOutboxHelper,
    ) { }

    private fail(code: ErrorCode, grpc: GrpcStatus, details?: Record<string, unknown>): never {
        throw new RpcException({ code: grpc, message: JSON.stringify({ code, ...details }) });
    }

    async execute(input: ReleaseHoldInput): Promise<ReleaseHoldOutput> {
        if (!input.holdId) {
            this.fail(ErrorCode.VALIDATION_FAILED, GrpcStatus.INVALID_ARGUMENT);
        }

        return this.dataSource.transaction(async (em) => {
            const hold = await this.holdsRepo.findHoldForUpdate(em, input.holdId);

            if (!hold || (input.travellerId && hold.traveller_id !== input.travellerId)) {
                this.fail(ErrorCode.HOLD_NOT_FOUND, GrpcStatus.NOT_FOUND, { holdId: input.holdId });
            }

            if (hold.status === 'confirmed') {
                this.fail(ErrorCode.BOOKING_ALREADY_CONFIRMED, GrpcStatus.FAILED_PRECONDITION, {
                    holdId: hold.id,
                });
            }

            if (hold.status !== 'active') {
                return { holdId: hold.id, status: hold.status, released: false };
            }

            const reason = input.reason ?? 'MANUAL_RELEASE';
            const tripIds = await this.holdsRepo.releaseSingleHold(em, hold.id, reason);

            await this.outboxHelper.emitHoldsReleasedBatch(
                em,
                [{ holdId: hold.id, travellerId: hold.traveller_id, tripIds, reason }],
                input.correlationId,
            );

            return { holdId: hold.id, status: 'released', released: true };
        });
    }
}