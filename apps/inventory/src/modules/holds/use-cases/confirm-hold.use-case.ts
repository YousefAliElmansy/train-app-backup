import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource } from 'typeorm';
import { ErrorCode } from '@app/common';
import { HoldsRepository } from '../repositories/holds.repository';
import { HoldOutboxHelper } from '../helpers/hold-outbox.helper';

export interface ConfirmHoldInput {
    holdId: string;
    travellerId?: string;
    bookingId?: string;
    correlationId?: string;
}

export interface ConfirmHoldOutput {
    holdId: string;
    status: string;
    confirmed: boolean;
}

@Injectable()
export class ConfirmHoldUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly holdsRepo: HoldsRepository,
        private readonly outboxHelper: HoldOutboxHelper,
    ) { }

    private fail(code: ErrorCode, grpc: GrpcStatus, details?: Record<string, unknown>): never {
        throw new RpcException({ code: grpc, message: JSON.stringify({ code, ...details }) });
    }

    async execute(input: ConfirmHoldInput): Promise<ConfirmHoldOutput> {
        if (!input.holdId) {
            this.fail(ErrorCode.VALIDATION_FAILED, GrpcStatus.INVALID_ARGUMENT);
        }

        return this.dataSource.transaction(async (em) => {
            const hold = await this.holdsRepo.findHoldForUpdate(em, input.holdId);

            if (!hold || (input.travellerId && hold.traveller_id !== input.travellerId)) {
                this.fail(ErrorCode.HOLD_NOT_FOUND, GrpcStatus.NOT_FOUND, { holdId: input.holdId });
            }

            if (hold.status === 'confirmed') {
                return { holdId: hold.id, status: 'confirmed', confirmed: true };
            }

            if (hold.status !== 'active') {
                return { holdId: hold.id, status: hold.status, confirmed: false };
            }

            const tripIds = await this.holdsRepo.confirmSingleHold(em, hold.id);

            await this.outboxHelper.emitHoldConfirmed(em, {
                holdId: hold.id,
                travellerId: hold.traveller_id,
                bookingId: input.bookingId,
                tripIds,
                correlationId: input.correlationId,
            });

            return { holdId: hold.id, status: 'confirmed', confirmed: true };
        });
    }
}