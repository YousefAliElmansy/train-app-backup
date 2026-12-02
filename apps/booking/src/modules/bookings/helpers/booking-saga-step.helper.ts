import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { BookingSagaStep, SagaStepStatus } from '../entities/booking-saga-step.entity';

@Injectable()
export class BookingSagaStepHelper {
    async ensurePendingStep(
        em: EntityManager,
        params: {
            bookingId: string;
            stepName: string;
            idempotencyKey: string;
            payload: Record<string, any>;
        },
    ): Promise<void> {
        const existing = await em.findOne(BookingSagaStep, {
            where: { bookingId: params.bookingId, stepName: params.stepName },
        });

        if (!existing) {
            await em.save(
                BookingSagaStep,
                em.create(BookingSagaStep, {
                    id: uuidv4(),
                    bookingId: params.bookingId,
                    stepName: params.stepName,
                    idempotencyKey: params.idempotencyKey,
                    status: SagaStepStatus.PENDING,
                    attempts: 0,
                    payload: params.payload,
                }),
            );
        }
    }

    async markStepCompleted(
        em: EntityManager,
        bookingId: string,
        stepName: string,
    ): Promise<void> {
        await em.update(
            BookingSagaStep,
            { bookingId, stepName },
            {
                status: SagaStepStatus.COMPLETED,
                attempts: () => 'attempts + 1',
                lastError: null,
            },
        );
    }
}