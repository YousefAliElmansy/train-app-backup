import { Test, TestingModule } from '@nestjs/testing';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource } from 'typeorm';
import { ErrorCode, FieldErrorCode } from '@app/common';
import { PublishTripUseCase } from './publish-trip.use-case';
import { Schedule } from '../../entities/schedule.entity';
import { ScheduledTrip } from '../../entities/scheduled-trip.entity';
import { TripFare } from '../../entities/trip-fare.entity';
import { TripsCacheService } from '../../trips-cache.service';
import { CairoTimeHelper } from '../../helpers/cairo-time.helper';
import { SearchTripsValidator } from '../../validators/search-trips.validator';
import { OperatorAuditOutboxHelper } from '../../helpers/operator-audit-outbox.helper';

describe('PublishTripUseCase', () => {
    let useCase: PublishTripUseCase;
    let dataSource: { transaction: jest.Mock };
    let tripsCache: jest.Mocked<TripsCacheService>;
    let auditHelper: jest.Mocked<OperatorAuditOutboxHelper>;
    let scheduleRepo: { findOne: jest.Mock };
    let tripRepo: { findOne: jest.Mock; create: jest.Mock; save: jest.Mock; find: jest.Mock };
    let fareRepo: { find: jest.Mock; create: jest.Mock; save: jest.Mock };

    const SCHEDULE_ID = '11111111-1111-4111-8111-111111111111';
    const TRAIN_ID = '22222222-2222-4222-8222-222222222222';
    const NEW_TRIP_ID = '33333333-3333-4333-8333-333333333333';
    const PREV_TRIP_NO_FARES_ID = '44444444-4444-4444-8444-444444444444';
    const PREV_TRIP_WITH_FARES_ID = '55555555-5555-4555-8555-555555555555';
    const ACTOR_ID = '66666666-6666-4666-8666-666666666666';
    const AUDIT_ID = '77777777-7777-4777-8777-777777777777';

    beforeEach(async () => {
        jest.spyOn(CairoTimeHelper, 'getNowInfo').mockReturnValue({
            cairoDateStr: '2026-11-19',
            cairoMinutesNow: 600,
        } as any);

        scheduleRepo = { findOne: jest.fn() };
        tripRepo = {
            findOne: jest.fn(),
            create: jest.fn().mockImplementation((dto) => ({ id: NEW_TRIP_ID, ...dto })),
            save: jest.fn().mockImplementation((entity) => Promise.resolve(entity)),
            find: jest.fn().mockResolvedValue([]),
        };
        fareRepo = {
            find: jest.fn().mockResolvedValue([]),
            create: jest.fn().mockImplementation((dto) => dto),
            save: jest.fn().mockImplementation((entities) => Promise.resolve(entities)),
        };

        const mockManager = {
            getRepository: jest.fn().mockImplementation((entity) => {
                if (entity === Schedule) return scheduleRepo;
                if (entity === ScheduledTrip) return tripRepo;
                if (entity === TripFare) return fareRepo;
                return {};
            }),
        };

        dataSource = {
            transaction: jest.fn().mockImplementation((cb) => cb(mockManager)),
        };

        const mockCache = {
            invalidateTagsAndBumpEpochs: jest.fn().mockResolvedValue(undefined),
        };

        const mockAuditHelper = {
            assertOperatorRole: jest.fn(),
            recordAuditAndOutbox: jest.fn().mockResolvedValue({ id: AUDIT_ID }),
        };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                PublishTripUseCase,
                SearchTripsValidator,
                { provide: DataSource, useValue: dataSource },
                { provide: TripsCacheService, useValue: mockCache },
                { provide: OperatorAuditOutboxHelper, useValue: mockAuditHelper },
            ],
        }).compile();

        useCase = module.get(PublishTripUseCase);
        tripsCache = module.get(TripsCacheService);
        auditHelper = module.get(OperatorAuditOutboxHelper);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('should publish a new trip, copy template fares from the latest previous trip with fares, record audit/outbox, and invalidate cache', async () => {
        scheduleRepo.findOne.mockResolvedValue({ id: SCHEDULE_ID, trainId: TRAIN_ID });
        tripRepo.findOne.mockResolvedValue(null);
        tripRepo.find.mockResolvedValue([
            { id: PREV_TRIP_NO_FARES_ID },
            { id: PREV_TRIP_WITH_FARES_ID },
        ]);

        const templateFares = [
            {
                originStationId: 'orig-1',
                destinationStationId: 'dest-1',
                coachClassId: 'class-1',
                pricePiasters: 35000,
            },
        ];
        fareRepo.find
            .mockResolvedValueOnce([]) // first previous trip has no fares
            .mockResolvedValueOnce(templateFares); // second previous trip has fares

        const result = await useCase.execute({
            schedule_id: SCHEDULE_ID,
            service_date: '2026-11-25',
            actor_id: ACTOR_ID,
            actor_role: 'OPERATOR',
            correlation_id: 'corr-999',
        });

        expect(auditHelper.assertOperatorRole).toHaveBeenCalledWith(ACTOR_ID, 'OPERATOR');
        expect(tripRepo.save).toHaveBeenCalledWith(
            expect.objectContaining({
                scheduleId: SCHEDULE_ID,
                trainId: TRAIN_ID,
                serviceDate: '2026-11-25',
                status: 'SCHEDULED',
                delayMinutes: 0,
            }),
        );

        expect(fareRepo.find).toHaveBeenCalledTimes(2);
        expect(fareRepo.save).toHaveBeenCalledWith([
            expect.objectContaining({
                tripId: NEW_TRIP_ID,
                originStationId: 'orig-1',
                destinationStationId: 'dest-1',
                coachClassId: 'class-1',
                pricePiasters: 35000,
                effectiveFrom: expect.any(Date),
            }),
        ]);

        expect(auditHelper.recordAuditAndOutbox).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                actorId: ACTOR_ID,
                actorRole: 'OPERATOR',
                action: 'PUBLISH_TRIP',
                entityType: 'SCHEDULED_TRIP',
                entityId: NEW_TRIP_ID,
                beforeState: null,
                afterState: {
                    tripId: NEW_TRIP_ID,
                    scheduleId: SCHEDULE_ID,
                    serviceDate: '2026-11-25',
                    status: 'SCHEDULED',
                },
                reason: 'Schedule published by operator',
                eventType: 'catalog.schedule.published',
                eventPayload: expect.objectContaining({
                    eventId: expect.any(String),
                    tripId: NEW_TRIP_ID,
                    scheduleId: SCHEDULE_ID,
                    serviceDate: '2026-11-25',
                    correlationId: 'corr-999',
                }),
            }),
        );

        expect(tripsCache.invalidateTagsAndBumpEpochs).toHaveBeenCalledWith(['tag:date:2026-11-25'], []);
        expect(result).toEqual({
            success: true,
            audit_log_id: AUDIT_ID,
            entity_id: NEW_TRIP_ID,
            message: 'Trip published successfully for 2026-11-25',
        });
    });

    it('should publish a trip cleanly without saving fares when no previous trips have fares', async () => {
        scheduleRepo.findOne.mockResolvedValue({ id: SCHEDULE_ID, trainId: TRAIN_ID });
        tripRepo.findOne.mockResolvedValue(null);
        tripRepo.find.mockResolvedValue([]);

        const result = await useCase.execute({
            schedule_id: SCHEDULE_ID,
            service_date: '2026-11-19', // today is allowed
            actor_id: ACTOR_ID,
            actor_role: 'ADMIN',
            reason: 'Extra holiday train',
        });

        expect(fareRepo.save).not.toHaveBeenCalled();
        expect(auditHelper.recordAuditAndOutbox).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ reason: 'Extra holiday train' }),
        );
        expect(result.success).toBe(true);
    });

    it('should throw FIELD_INVALID_FORMAT when service_date is missing or not YYYY-MM-DD', async () => {
        try {
            await useCase.execute({
                schedule_id: SCHEDULE_ID,
                service_date: '20-11-2026',
                actor_id: ACTOR_ID,
                actor_role: 'OPERATOR',
            });
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const parsed = JSON.parse(err.getError().message);
            expect(parsed.details[0].code).toBe(FieldErrorCode.FIELD_INVALID_FORMAT);
        }

        expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('should throw FIELD_OUT_OF_RANGE when service_date is in the past', async () => {
        try {
            await useCase.execute({
                schedule_id: SCHEDULE_ID,
                service_date: '2026-11-18',
                actor_id: ACTOR_ID,
                actor_role: 'OPERATOR',
            });
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const parsed = JSON.parse(err.getError().message);
            expect(parsed.details[0].code).toBe(FieldErrorCode.FIELD_OUT_OF_RANGE);
        }

        expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('should throw NOT_FOUND RpcException when schedule does not exist', async () => {
        scheduleRepo.findOne.mockResolvedValue(null);

        try {
            await useCase.execute({
                schedule_id: SCHEDULE_ID,
                service_date: '2026-11-25',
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

        expect(tripsCache.invalidateTagsAndBumpEpochs).not.toHaveBeenCalled();
    });

    it('should throw FIELD_NOT_ALLOWED when a trip already exists for the schedule on service_date', async () => {
        scheduleRepo.findOne.mockResolvedValue({ id: SCHEDULE_ID, trainId: TRAIN_ID });
        tripRepo.findOne.mockResolvedValue({ id: 'existing-trip-id' });

        try {
            await useCase.execute({
                schedule_id: SCHEDULE_ID,
                service_date: '2026-11-25',
                actor_id: ACTOR_ID,
                actor_role: 'OPERATOR',
            });
            fail('Expected RpcException');
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const parsed = JSON.parse(err.getError().message);
            expect(parsed.details[0].code).toBe(FieldErrorCode.FIELD_NOT_ALLOWED);
        }

        expect(tripRepo.save).not.toHaveBeenCalled();
        expect(tripsCache.invalidateTagsAndBumpEpochs).not.toHaveBeenCalled();
    });
});