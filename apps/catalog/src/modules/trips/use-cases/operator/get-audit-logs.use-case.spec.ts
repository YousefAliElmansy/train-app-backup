import { Test, TestingModule } from '@nestjs/testing';
import { RpcException } from '@nestjs/microservices';
import { DataSource } from 'typeorm';
import { GetAuditLogsUseCase } from './get-audit-logs.use-case';
import { SearchTripsValidator } from '../../validators/search-trips.validator';

describe('GetAuditLogsUseCase', () => {
    let useCase: GetAuditLogsUseCase;
    let dataSource: { getRepository: jest.Mock };
    let qb: any;

    const ENTITY_ID = '11111111-1111-4111-8111-111111111111';
    const ACTOR_ID = '22222222-2222-4222-8222-222222222222';
    const LOG_ID_1 = '33333333-3333-4333-8333-333333333333';
    const LOG_ID_2 = '44444444-4444-4444-8444-444444444444';

    const createdAt1 = new Date('2026-11-19T18:00:00.000Z');
    const createdAt2 = new Date('2026-11-19T17:30:00.000Z');

    const mockLogs = [
        {
            id: LOG_ID_1,
            actorId: ACTOR_ID,
            actorRole: 'OPERATOR',
            action: 'CANCEL_TRIP',
            entityType: 'SCHEDULED_TRIP',
            entityId: ENTITY_ID,
            beforeState: { status: 'SCHEDULED' },
            afterState: { status: 'CANCELLED' },
            reason: 'Track maintenance',
            createdAt: createdAt1,
        },
        {
            id: LOG_ID_2,
            actorId: ACTOR_ID,
            actorRole: 'ADMIN',
            action: 'CREATE_TRIP',
            entityType: 'SCHEDULED_TRIP',
            entityId: ENTITY_ID,
            beforeState: null,
            afterState: null,
            reason: null,
            createdAt: createdAt2,
        },
    ];

    beforeEach(async () => {
        qb = {
            orderBy: jest.fn().mockReturnThis(),
            take: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            getMany: jest.fn().mockResolvedValue([]),
        };

        dataSource = {
            getRepository: jest.fn().mockReturnValue({
                createQueryBuilder: jest.fn().mockReturnValue(qb),
            }),
        };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                GetAuditLogsUseCase,
                SearchTripsValidator,
                { provide: DataSource, useValue: dataSource },
            ],
        }).compile();

        useCase = module.get(GetAuditLogsUseCase);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    it('should return mapped audit logs with default limit 20 when no filters are provided', async () => {
        qb.getMany.mockResolvedValue(mockLogs);

        const result = await useCase.execute({});

        expect(qb.orderBy).toHaveBeenCalledWith('log.createdAt', 'DESC');
        expect(qb.take).toHaveBeenCalledWith(20);
        expect(qb.where).not.toHaveBeenCalled();

        expect(result).toEqual({
            items: [
                {
                    id: LOG_ID_1,
                    actor_id: ACTOR_ID,
                    actor_role: 'OPERATOR',
                    action: 'CANCEL_TRIP',
                    entity_type: 'SCHEDULED_TRIP',
                    entity_id: ENTITY_ID,
                    before_state_json: JSON.stringify({ status: 'SCHEDULED' }),
                    after_state_json: JSON.stringify({ status: 'CANCELLED' }),
                    reason: 'Track maintenance',
                    created_at: createdAt1.toISOString(),
                },
                {
                    id: LOG_ID_2,
                    actor_id: ACTOR_ID,
                    actor_role: 'ADMIN',
                    action: 'CREATE_TRIP',
                    entity_type: 'SCHEDULED_TRIP',
                    entity_id: ENTITY_ID,
                    before_state_json: '',
                    after_state_json: '',
                    reason: '',
                    created_at: createdAt2.toISOString(),
                },
            ],
        });
    });

    it('should filter by trimmed entity_id and apply custom valid limit', async () => {
        qb.getMany.mockResolvedValue([mockLogs[0]]);

        const result = await useCase.execute({
            entity_id: `  ${ENTITY_ID}  `,
            limit: 50,
        });

        expect(qb.take).toHaveBeenCalledWith(50);
        expect(qb.where).toHaveBeenCalledWith('log.entityId = :entityId', { entityId: ENTITY_ID });
        expect(result.items).toHaveLength(1);
        expect(result.items[0].id).toBe(LOG_ID_1);
    });

    it('should fallback to default limit 20 when limit is <= 0 or > 100', async () => {
        await useCase.execute({ limit: 0 });
        expect(qb.take).toHaveBeenLastCalledWith(20);

        await useCase.execute({ limit: -5 });
        expect(qb.take).toHaveBeenLastCalledWith(20);

        await useCase.execute({ limit: 101 });
        expect(qb.take).toHaveBeenLastCalledWith(20);

        await useCase.execute({ limit: 100 });
        expect(qb.take).toHaveBeenLastCalledWith(100);
    });

    it('should ignore whitespace-only entity_id without applying where filter', async () => {
        await useCase.execute({ entity_id: '   ' });

        expect(qb.where).not.toHaveBeenCalled();
    });

    it('should throw VALIDATION_FAILED RpcException when entity_id is not a valid UUID', async () => {
        await expect(
            useCase.execute({ entity_id: 'not-a-valid-uuid' }),
        ).rejects.toThrow(RpcException);

        expect(qb.getMany).not.toHaveBeenCalled();
    });
});