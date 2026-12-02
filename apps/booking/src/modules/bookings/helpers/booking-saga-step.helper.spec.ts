import { EntityManager } from 'typeorm';
import { BookingSagaStep, SagaStepStatus } from '../entities/booking-saga-step.entity';
import { BookingSagaStepHelper } from './booking-saga-step.helper';

describe('BookingSagaStepHelper', () => {
    let helper: BookingSagaStepHelper;
    let entityManagerMock: {
        findOne: jest.Mock;
        create: jest.Mock;
        save: jest.Mock;
        update: jest.Mock;
    };

    beforeEach(() => {
        entityManagerMock = {
            findOne: jest.fn().mockResolvedValue(null),
            create: jest.fn((_entity, dto) => dto),
            save: jest.fn().mockResolvedValue({}),
            update: jest.fn().mockResolvedValue({ affected: 1 }),
        };

        helper = new BookingSagaStepHelper();
    });

    describe('ensurePendingStep', () => {
        it('should create and save a PENDING saga step when none exists', async () => {
            const payload = { legs: [{ tripId: 'trip-905' }], language: 'ar' };

            await helper.ensurePendingStep(entityManagerMock as unknown as EntityManager, {
                bookingId: 'booking-1',
                stepName: 'LOCK_PRICE',
                idempotencyKey: 'price:booking-1',
                payload,
            });

            expect(entityManagerMock.findOne).toHaveBeenCalledWith(BookingSagaStep, {
                where: { bookingId: 'booking-1', stepName: 'LOCK_PRICE' },
            });
            expect(entityManagerMock.create).toHaveBeenCalledWith(
                BookingSagaStep,
                expect.objectContaining({
                    id: expect.any(String),
                    bookingId: 'booking-1',
                    stepName: 'LOCK_PRICE',
                    idempotencyKey: 'price:booking-1',
                    status: SagaStepStatus.PENDING,
                    attempts: 0,
                    payload,
                }),
            );
            expect(entityManagerMock.save).toHaveBeenCalledWith(BookingSagaStep, expect.any(Object));
        });

        it('should not create or save a duplicate step when one already exists', async () => {
            entityManagerMock.findOne.mockResolvedValueOnce({
                id: 'existing-step-1',
                bookingId: 'booking-1',
                stepName: 'LOCK_PRICE',
                status: SagaStepStatus.PENDING,
            });

            await helper.ensurePendingStep(entityManagerMock as unknown as EntityManager, {
                bookingId: 'booking-1',
                stepName: 'LOCK_PRICE',
                idempotencyKey: 'price:booking-1',
                payload: { legs: [] },
            });

            expect(entityManagerMock.findOne).toHaveBeenCalledWith(BookingSagaStep, {
                where: { bookingId: 'booking-1', stepName: 'LOCK_PRICE' },
            });
            expect(entityManagerMock.create).not.toHaveBeenCalled();
            expect(entityManagerMock.save).not.toHaveBeenCalled();
        });
    });

    describe('markStepCompleted', () => {
        it('should update step to COMPLETED, increment attempts, and clear lastError', async () => {
            await helper.markStepCompleted(
                entityManagerMock as unknown as EntityManager,
                'booking-1',
                'HOLD_SEATS',
            );

            expect(entityManagerMock.update).toHaveBeenCalledWith(
                BookingSagaStep,
                { bookingId: 'booking-1', stepName: 'HOLD_SEATS' },
                expect.objectContaining({
                    status: SagaStepStatus.COMPLETED,
                    lastError: null,
                    attempts: expect.any(Function),
                }),
            );

            const updateArg = entityManagerMock.update.mock.calls[0][2];
            expect(updateArg.attempts()).toBe('attempts + 1');
        });
    });
});