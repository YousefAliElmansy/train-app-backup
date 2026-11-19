import { Test, TestingModule } from '@nestjs/testing';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource } from 'typeorm';
import { ErrorCode, FieldErrorCode } from '@app/common';
import { CancelTripUseCase } from './cancel-trip.use-case';
import { TripsCacheService } from '../../trips-cache.service';
import { SearchTripsValidator } from '../../validators/search-trips.validator';
import { OperatorAuditOutboxHelper } from '../../helpers/operator-audit-outbox.helper';

describe('CancelTripUseCase', () => {
    let useCase: CancelTripUseCase;
    let dataSource: { transaction: jest.Mock };
    let tripsCache: jest.Mocked<TripsCacheService>;
    let auditHelper: jest.Mocked<OperatorAuditOutboxHelper>;
    let tripRepo: { findOne: jest.Mock; save: jest.Mock };

    const TRIP_ID = '11111111-1111-4111-8111-111111111111';
    const ACTOR_ID = '22222222-2222-4222-8222-222222222222';
    const AUDIT_ID = '33333333-3333-4333-8333-333333333333';

    beforeEach(async () => {
        tripRepo = {
            findOne: jest.fn(),
            save: jest.fn().mockImplementation((entity) => Promise.resolve(entity)),
        };

        const mockManager = {
            getRepository: jest.fn().mockReturnValue(tripRepo),
        };

        dataSource = {
            transaction: jest.fn().mockImplementation((cb) => cb(mockManager)),
        };

        const mockCache = {
            buildTripEpochKey: jest.fn().mockReturnValue(`epoch:trip:${TRIP_ID}`),
            invalidateTagsAndBumpEpochs: jest.fn().mockResolvedValue(undefined),
        };

        const mockAuditHelper = {
            assertOperatorRole: jest.fn(),
            recordAuditAndOutbox: jest.fn().mockResolvedValue({ id: AUDIT_ID }),
        };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                CancelTripUseCase,
                SearchTripsValidator,
                { provide: DataSource, useValue: dataSource },
                { provide: TripsCacheService, useValue: mockCache },
                { provide: OperatorAuditOutboxHelper, useValue: mockAuditHelper },
            ],
        }).compile();

        useCase = module.get(CancelTripUseCase);
        tripsCache = module.get(TripsCacheService);
        auditHelper = module.get(OperatorAuditOutboxHelper);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    it('should cancel an active trip, record audit/outbox event, and invalidate cache', async () => {
        const mockTrip = {
            id: TRIP_ID,
            status: 'SCHEDULED',
            serviceDate: '2026-11-20',
        };
        tripRepo.findOne.mockResolvedValue(mockTrip);

        const result = await useCase.execute({
            trip_id: TRIP_ID,
            actor_id: ACTOR_ID,
            actor_role: 'OPERATOR',
            reason: '  Track maintenance on main line  ',
            correlation_id: 'corr-123',
        });

        expect(auditHelper.assertOperatorRole).toHaveBeenCalledWith(ACTOR_ID, 'OPERATOR');
        expect(tripRepo.save).toHaveBeenCalledWith(
            expect.objectContaining({
                id: TRIP_ID,
                status: 'CANCELLED',
            }),
        );

        expect(auditHelper.recordAuditAndOutbox).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                actorId: ACTOR_ID,
                actorRole: 'OPERATOR',
                action: 'CANCEL_TRIP',
                entityType: 'SCHEDULED_TRIP',
                entityId: TRIP_ID,
                beforeState: { tripId: TRIP_ID, status: 'SCHEDULED' },
                afterState: { tripId: TRIP_ID, status: 'CANCELLED' },
                reason: 'Track maintenance on main line',
                eventType: 'catalog.trip.cancelled',
                eventPayload: expect.objectContaining({
                    eventId: expect.any(String),
                    tripId: TRIP_ID,
                    serviceDate: '2026-11-20',
                    reason: 'Track maintenance on main line',
                    correlationId: 'corr-123',
                }),
            }),
        );

        expect(tripsCache.invalidateTagsAndBumpEpochs).toHaveBeenCalledWith(
            [`tag:trip:${TRIP_ID}`, 'tag:date:2026-11-20'],
            [`epoch:trip:${TRIP_ID}`],
        );

        expect(result).toEqual({
            success: true,
            audit_log_id: AUDIT_ID,
            entity_id: TRIP_ID,
            message: 'Trip cancelled successfully',
        });
    });

    it('should propagate error when actor lacks operator role', async () => {
        auditHelper.assertOperatorRole.mockImplementation(() => {
            throw new RpcException({ code: GrpcStatus.PERMISSION_DENIED, message: 'Forbidden' });
        });

        await expect(
            useCase.execute({
                trip_id: TRIP_ID,
                actor_id: ACTOR_ID,
                actor_role: 'PASSENGER',
                reason: 'Valid reason',
            }),
        ).rejects.toThrow(RpcException);

        expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('should throw VALIDATION_FAILED when trip_id is not a valid UUID', async () => {
        await expect(
            useCase.execute({
                trip_id: 'invalid-uuid',
                actor_id: ACTOR_ID,
                actor_role: 'OPERATOR',
                reason: 'Valid reason',
            }),
        ).rejects.toThrow(RpcException);

        expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('should throw FIELD_TOO_SHORT when cancellation reason is shorter than 3 characters', async () => {
        try {
            await useCase.execute({
                trip_id: TRIP_ID,
                actor_id: ACTOR_ID,
                actor_role: 'OPERATOR',
                reason: '  ab  ',
            });
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const parsed = JSON.parse(err.getError().message);
            expect(parsed.details[0].code).toBe(FieldErrorCode.FIELD_TOO_SHORT);
        }

        expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('should throw NOT_FOUND RpcException when trip does not exist', async () => {
        tripRepo.findOne.mockResolvedValue(null);

        try {
            await useCase.execute({
                trip_id: TRIP_ID,
                actor_id: ACTOR_ID,
                actor_role: 'OPERATOR',
                reason: 'Weather disruption',
            });
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const errorObj = err.getError();
            expect(errorObj.code).toBe(GrpcStatus.NOT_FOUND);
            expect(JSON.parse(errorObj.message).errorCode).toBe(ErrorCode.TRIP_NOT_FOUND);
        }

        expect(tripsCache.invalidateTagsAndBumpEpochs).not.toHaveBeenCalled();
    });

    it('should throw FAILED_PRECONDITION RpcException when trip is already cancelled', async () => {
        tripRepo.findOne.mockResolvedValue({
            id: TRIP_ID,
            status: 'CANCELLED',
            serviceDate: '2026-11-20',
        });

        try {
            await useCase.execute({
                trip_id: TRIP_ID,
                actor_id: ACTOR_ID,
                actor_role: 'OPERATOR',
                reason: 'Duplicate cancellation',
            });
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const errorObj = err.getError();
            expect(errorObj.code).toBe(GrpcStatus.FAILED_PRECONDITION);
            expect(JSON.parse(errorObj.message).errorCode).toBe(ErrorCode.TRIP_CANCELLED);
        }

        expect(tripRepo.save).not.toHaveBeenCalled();
        expect(tripsCache.invalidateTagsAndBumpEpochs).not.toHaveBeenCalled();
    });
});