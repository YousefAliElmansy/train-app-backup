import { Test, TestingModule } from '@nestjs/testing';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { ErrorCode } from '@app/common';
import { OperatorAuditOutboxHelper } from './operator-audit-outbox.helper';
import { SearchTripsValidator } from '../validators/search-trips.validator';
import { CatalogAuditLog } from '../entities/catalog-audit-log.entity';

describe('OperatorAuditOutboxHelper', () => {
    let helper: OperatorAuditOutboxHelper;
    let auditRepo: { create: jest.Mock; save: jest.Mock };
    let manager: { getRepository: jest.Mock; query: jest.Mock };

    const ACTOR_ID = '11111111-1111-4111-8111-111111111111';
    const ENTITY_ID = '22222222-2222-4222-8222-222222222222';
    const TRIP_ID = '33333333-3333-4333-8333-333333333333';
    const AUDIT_ID = '44444444-4444-4444-8444-444444444444';

    beforeEach(async () => {
        auditRepo = {
            create: jest.fn().mockImplementation((dto) => ({ id: AUDIT_ID, ...dto })),
            save: jest.fn().mockImplementation((entity) => Promise.resolve(entity)),
        };

        manager = {
            getRepository: jest.fn().mockReturnValue(auditRepo),
            query: jest.fn().mockResolvedValue(undefined),
        };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                OperatorAuditOutboxHelper,
                SearchTripsValidator,
            ],
        }).compile();

        helper = module.get(OperatorAuditOutboxHelper);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    describe('assertOperatorRole', () => {
        it('should allow OPERATOR and ADMIN roles regardless of casing or surrounding whitespace', () => {
            expect(() => helper.assertOperatorRole(ACTOR_ID, 'operator')).not.toThrow();
            expect(() => helper.assertOperatorRole(ACTOR_ID, '  ADMIN  ')).not.toThrow();
        });

        it('should throw PERMISSION_DENIED RpcException when actorId is missing', () => {
            try {
                helper.assertOperatorRole('', 'OPERATOR');
                fail('Expected RpcException');
            } catch (err: any) {
                expect(err).toBeInstanceOf(RpcException);
                const errorObj = err.getError();
                expect(errorObj.code).toBe(GrpcStatus.PERMISSION_DENIED);
                expect(JSON.parse(errorObj.message).errorCode).toBe(ErrorCode.FORBIDDEN);
            }
        });

        it('should throw PERMISSION_DENIED RpcException when actorRole is unauthorized or missing', () => {
            for (const invalidRole of [undefined, '', 'PASSENGER', 'GUEST']) {
                try {
                    helper.assertOperatorRole(ACTOR_ID, invalidRole);
                    fail(`Expected RpcException for role ${invalidRole}`);
                } catch (err: any) {
                    expect(err).toBeInstanceOf(RpcException);
                    const errorObj = err.getError();
                    expect(errorObj.code).toBe(GrpcStatus.PERMISSION_DENIED);
                    expect(JSON.parse(errorObj.message).errorCode).toBe(ErrorCode.FORBIDDEN);
                }
            }
        });
    });

    describe('recordAuditAndOutbox', () => {
        it('should save CatalogAuditLog and insert outbox event using provided eventId, correlationId, and tripId', async () => {
            const payload = {
                eventId: 'evt-explicit-123',
                correlationId: 'corr-explicit-456',
                tripId: TRIP_ID,
                newPricePiasters: 35000,
            };

            const saved = await helper.recordAuditAndOutbox(manager as any, {
                actorId: ACTOR_ID,
                actorRole: 'admin',
                action: 'UPDATE_FARE',
                entityType: 'TRIP_FARE',
                entityId: ENTITY_ID,
                beforeState: { pricePiasters: 30000 },
                afterState: { pricePiasters: 35000 },
                reason: 'Tariff update',
                eventType: 'catalog.fare.updated',
                eventPayload: payload,
            });

            expect(manager.getRepository).toHaveBeenCalledWith(CatalogAuditLog);
            expect(auditRepo.create).toHaveBeenCalledWith({
                actorId: ACTOR_ID,
                actorRole: 'ADMIN',
                action: 'UPDATE_FARE',
                entityType: 'TRIP_FARE',
                entityId: ENTITY_ID,
                beforeState: { pricePiasters: 30000 },
                afterState: { pricePiasters: 35000 },
                reason: 'Tariff update',
            });
            expect(auditRepo.save).toHaveBeenCalledTimes(1);
            expect(saved.id).toBe(AUDIT_ID);

            expect(manager.query).toHaveBeenCalledTimes(1);
            const [sql, params] = manager.query.mock.calls[0];
            expect(sql).toContain('INSERT INTO outbox_events');
            expect(params).toEqual([
                'evt-explicit-123',
                'catalog.fare.updated',
                'catalog.fare.updated',
                'CATALOG',
                TRIP_ID,
                JSON.stringify(payload),
                JSON.stringify({
                    correlationId: 'corr-explicit-456',
                    actorId: ACTOR_ID,
                    source: 'catalog-service',
                }),
            ]);
        });

        it('should fallback to default OPERATOR role, entityId as aggregate_id, and generated UUIDs when optional fields are omitted', async () => {
            const payload = { status: 'CANCELLED' };

            await helper.recordAuditAndOutbox(manager as any, {
                actorId: ACTOR_ID,
                action: 'CANCEL_TRIP',
                entityType: 'SCHEDULED_TRIP',
                entityId: ENTITY_ID,
                beforeState: null,
                afterState: { status: 'CANCELLED' },
                reason: 'Track maintenance',
                eventType: 'catalog.trip.cancelled',
                eventPayload: payload,
            });

            expect(auditRepo.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    actorRole: 'OPERATOR',
                }),
            );

            const [, params] = manager.query.mock.calls[0];
            expect(params[0]).toMatch(
                /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
            );
            expect(params[4]).toBe(ENTITY_ID);

            const parsedHeaders = JSON.parse(params[6]);
            expect(parsedHeaders).toEqual({
                correlationId: expect.stringMatching(
                    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
                ),
                actorId: ACTOR_ID,
                source: 'catalog-service',
            });
        });
    });
});