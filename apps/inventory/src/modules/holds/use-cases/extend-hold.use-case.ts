import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource } from 'typeorm';
import { ErrorCode } from '@app/common';
import { InvHold } from '../entities/inv-hold.entity';
import { HoldsRepository } from '../repositories/holds.repository';
import { HoldWindowPolicy } from '../policies/hold-window.policy';
import { ExtendHoldInput, ExtendHoldOutput } from '../types/hold.types';


@Injectable()
export class ExtendHoldUseCase {
    constructor(
        private readonly dataSource: DataSource,
        private readonly holdsRepo: HoldsRepository,
        private readonly windowPolicy: HoldWindowPolicy,
    ) { }

    private fail(code: ErrorCode, grpc: GrpcStatus, details?: Record<string, unknown>): never {
        throw new RpcException({ code: grpc, message: JSON.stringify({ code, ...details }) });
    }

    async execute(input: ExtendHoldInput): Promise<ExtendHoldOutput> {
        if (!input.holdId) {
            this.fail(ErrorCode.VALIDATION_FAILED, GrpcStatus.INVALID_ARGUMENT);
        }

        return this.dataSource.transaction(async (em) => {
            const serverNow = new Date();
            const hold = await this.holdsRepo.findHoldForUpdate(em, input.holdId);

            if (!hold || (input.travellerId && hold.traveller_id !== input.travellerId)) {
                this.fail(ErrorCode.HOLD_NOT_FOUND, GrpcStatus.NOT_FOUND, { holdId: input.holdId });
            }

            if (hold.status !== 'active' || hold.expires_at.getTime() <= serverNow.getTime()) {
                this.fail(ErrorCode.BOOKING_HOLD_EXPIRED, GrpcStatus.FAILED_PRECONDITION, {
                    holdId: hold.id,
                });
            }

            if (hold.extended_once) {
                this.fail(ErrorCode.HOLD_ALREADY_EXTENDED, GrpcStatus.FAILED_PRECONDITION, {
                    holdId: hold.id,
                });
            }

            const departures = await this.holdsRepo.getHoldDepartureTimes(em, hold.id);
            const newExpiresAt = this.windowPolicy.computeExtendedExpiresAt(
                hold.expires_at,
                departures,
            );

            if (newExpiresAt.getTime() <= serverNow.getTime()) {
                this.fail(ErrorCode.SALES_CLOSED, GrpcStatus.FAILED_PRECONDITION, {
                    holdId: hold.id,
                });
            }

            await em.getRepository(InvHold).update(
                { id: hold.id },
                { expires_at: newExpiresAt, extended_once: true },
            );

            return {
                holdId: hold.id,
                status: 'active',
                extended: true,
                serverNow: serverNow.toISOString(),
                expiresAt: newExpiresAt.toISOString(),
            };
        });
    }
}