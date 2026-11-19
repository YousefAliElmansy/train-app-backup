import { Test, TestingModule } from '@nestjs/testing';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource } from 'typeorm';
import { ErrorCode, FieldErrorCode } from '@app/common';
import { UpdateTripFareUseCase } from './update-trip-fare.use-case';
import { ScheduledTrip } from '../../entities/scheduled-trip.entity';
import { TripFare } from '../../entities/trip-fare.entity';
import { TripsCacheService } from '../../trips-cache.service';
import { SearchTripsValidator } from '../../validators/search-trips.validator';
import { OperatorAuditOutboxHelper } from '../../helpers/operator-audit-outbox.helper';

describe('UpdateTripFareUseCase', () => {
    let useCase: UpdateTripFareUseCase;
    let dataSource: { transaction: jest.Mock };
    let tripsCache: jest.Mocked<TripsCacheService>;
    let auditHelper: jest.Mocked<OperatorAuditOutboxHelper>;
    let tripRepo: { findOne: jest.Mock };
    let fareRepo: { save: jest.Mock };

    const TRIP_ID = '11111111-1111-4111-8111-111111111111';
    const FARE_ID = '22222222-2222-4222-8222-222222222222';
    const ACTOR_ID = '33333333-3333-4333-8333-333333333333';
    const AUDIT_ID = '44444444-4444-4444-8444-444444444444';

    beforeEach(async () => {
        tripRepo = { findOne: jest.fn() };
        fareRepo = {
            save: jest.fn().mockImplementation((entity) => Promise.resolve(entity)),
        };

        const mockManager = {
            getRepository: jest.fn().mockImplementation((entity) => {
                if (entity === ScheduledTrip) return tripRepo;
                if (entity === TripFare) return fareRepo;
                return {};
            }),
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
                UpdateTripFareUseCase,
                SearchTripsValidator,
                { provide: DataSource, useValue: dataSource },
                { provide: TripsCacheService, useValue: mockCache },
                { provide: OperatorAuditOutboxHelper, useValue: mockAuditHelper },
            ],
        }).compile();

        useCase = module.get(UpdateTripFareUseCase);
        tripsCache = module.get(TripsCacheService);
        auditHelper = module.get(OperatorAuditOutboxHelper);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    it('should update trip fare, record audit/outbox event, and invalidate cache', async () => {
        const targetFare = {
            id: FARE_ID,
            pricePiasters: 30000,
            coachClass: { code: 'FIRST_AC' },
        };
        tripRepo.findOne.mockResolvedValue({
            id: TRIP_ID,
            status: 'SCHEDULED',
            serviceDate: '2026-11-20',
            fares: [targetFare],
        });

        const result = await useCase.execute({
            trip_id: TRIP_ID,
            coach_class_code: '  first_ac  ',
            new_price_piasters: 35000,
            actor_id: ACTOR_ID,
            actor_role: 'OPERATOR',
            reason: 'Seasonal tariff adjustment',
            correlation_id: 'corr-555',
        });

        expect(auditHelper.assertOperatorRole).toHaveBeenCalledWith(ACTOR_ID, 'OPERATOR');
        expect(fareRepo.save).toHaveBeenCalledWith(
            expect.objectContaining({
                id: FARE_ID,
                pricePiasters: 35000,
            }),
        );

        expect(auditHelper.recordAuditAndOutbox).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                actorId: ACTOR_ID,
                actorRole: 'OPERATOR',
                action: 'UPDATE_FARE',
                entityType: 'TRIP_FARE',
                entityId: FARE_ID,
                beforeState: {
                    tripId: TRIP_ID,
                    fareId: FARE_ID,
                    coachClassCode: 'FIRST_AC',
                    pricePiasters: 30000,
                },
                afterState: {
                    tripId: TRIP_ID,
                    fareId: FARE_ID,
                    coachClassCode: 'FIRST_AC',
                    pricePiasters: 35000,
                },
                reason: 'Seasonal tariff adjustment',
                eventType: 'catalog.fare.updated',
                eventPayload: expect.objectContaining({
                    eventId: expect.any(String),
                    tripId: TRIP_ID,
                    serviceDate: '2026-11-20',
                    coachClassCode: 'FIRST_AC',
                    oldPricePiasters: 30000,
                    newPricePiasters: 35000,
                    correlationId: 'corr-555',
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
            entity_id: FARE_ID,
            message: 'Fare for FIRST_AC updated to 35000 piasters',
        });
    });

    it('should throw FIELD_OUT_OF_RANGE when new_price_piasters is <= 0 or non-integer', async () => {
        for (const invalidPrice of [0, -100, 150.5]) {
            try {
                await useCase.execute({
                    trip_id: TRIP_ID,
                    coach_class_code: 'FIRST_AC',
                    new_price_piasters: invalidPrice,
                    actor_id: ACTOR_ID,
                    actor_role: 'OPERATOR',
                });
                fail(`Expected RpcException for price ${invalidPrice}`);
            } catch (err: any) {
                expect(err).toBeInstanceOf(RpcException);
                const parsed = JSON.parse(err.getError().message);
                expect(parsed.details[0].code).toBe(FieldErrorCode.FIELD_OUT_OF_RANGE);
            }
        }

        expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('should throw FIELD_REQUIRED when coach_class_code is empty', async () => {
        try {
            await useCase.execute({
                trip_id: TRIP_ID,
                coach_class_code: '   ',
                new_price_piasters: 25000,
                actor_id: ACTOR_ID,
                actor_role: 'OPERATOR',
            });
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const parsed = JSON.parse(err.getError().message);
            expect(parsed.details[0].code).toBe(FieldErrorCode.FIELD_REQUIRED);
        }

        expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('should throw NOT_FOUND RpcException when scheduled trip does not exist', async () => {
        tripRepo.findOne.mockResolvedValue(null);

        try {
            await useCase.execute({
                trip_id: TRIP_ID,
                coach_class_code: 'FIRST_AC',
                new_price_piasters: 25000,
                actor_id: ACTOR_ID,
                actor_role: 'OPERATOR',
            });
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const errorObj = err.getError();
            expect(errorObj.code).toBe(GrpcStatus.NOT_FOUND);
            expect(JSON.parse(errorObj.message).errorCode).toBe(ErrorCode.TRIP_NOT_FOUND);
        }
    });

    it('should throw FAILED_PRECONDITION RpcException when trip is cancelled', async () => {
        tripRepo.findOne.mockResolvedValue({
            id: TRIP_ID,
            status: 'CANCELLED',
            serviceDate: '2026-11-20',
            fares: [],
        });

        try {
            await useCase.execute({
                trip_id: TRIP_ID,
                coach_class_code: 'FIRST_AC',
                new_price_piasters: 25000,
                actor_id: ACTOR_ID,
                actor_role: 'OPERATOR',
            });
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const errorObj = err.getError();
            expect(errorObj.code).toBe(GrpcStatus.FAILED_PRECONDITION);
            expect(JSON.parse(errorObj.message).errorCode).toBe(ErrorCode.TRIP_CANCELLED);
        }

        expect(fareRepo.save).not.toHaveBeenCalled();
    });

    it('should throw NOT_FOUND RpcException when requested coach class is not found on the trip', async () => {
        tripRepo.findOne.mockResolvedValue({
            id: TRIP_ID,
            status: 'SCHEDULED',
            serviceDate: '2026-11-20',
            fares: [{ id: FARE_ID, pricePiasters: 20000, coachClass: { code: 'SECOND_AC' } }],
        });

        try {
            await useCase.execute({
                trip_id: TRIP_ID,
                coach_class_code: 'VIP_SLEEPER',
                new_price_piasters: 50000,
                actor_id: ACTOR_ID,
                actor_role: 'OPERATOR',
            });
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const errorObj = err.getError();
            expect(errorObj.code).toBe(GrpcStatus.NOT_FOUND);
            expect(JSON.parse(errorObj.message).errorCode).toBe(ErrorCode.NOT_FOUND);
        }

        expect(fareRepo.save).not.toHaveBeenCalled();
        expect(tripsCache.invalidateTagsAndBumpEpochs).not.toHaveBeenCalled();
    });
});