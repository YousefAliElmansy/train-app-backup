import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource } from 'typeorm';
import { OutboxService } from 'libs/outbox/src';
import { ErrorCode } from '@app/common';
import { Payment, PaymentStatus } from '../entities/payment.entity';
import { Refund, RefundStatus } from '../entities/refund.entity';
import { RefundActorType, RefundAuditLog } from '../entities/refund-audit-log.entity';
import { PaymentProvider } from '../providers/payment-provider.interface';
import { RetryFailedRefundParams, RetryFailedRefundUseCase } from './retry-failed-refund.use-case';

describe('RetryFailedRefundUseCase', () => {
    let useCase: RetryFailedRefundUseCase;
    let dataSourceMock: { transaction: jest.Mock };
    let outboxServiceMock: { emit: jest.Mock };
    let paymentProviderMock: {
        name: 'stripe' | 'test-double';
        createRefund: jest.Mock;
    };

    let txRefundRepoMock: {
        findOne: jest.Mock;
        find: jest.Mock;
        save: jest.Mock;
    };
    let txPaymentRepoMock: {
        findOne: jest.Mock;
        update: jest.Mock;
    };
    let txAuditRepoMock: {
        create: jest.Mock;
        save: jest.Mock;
    };
    let txManagerMock: { getRepository: jest.Mock };

    const baseParams: RetryFailedRefundParams = {
        refundId: 'ref-50',
        actorType: RefundActorType.OPERATOR,
        actorId: 'op-9',
        note: 'Manual retry',
        correlationId: 'corr-50',
    };

    const createRefundEntity = (overrides: Partial<Refund> = {}): Refund =>
        ({
            id: 'ref-50',
            idempotency_key: 'ref-key-50',
            payment_id: 'pay-50',
            booking_id: 'bkg-50',
            ticket_id: 'tkt-50',
            traveller_id: 'trv-50',
            provider: 'stripe',
            provider_intent_id: 'pi_50',
            provider_refund_id: null,
            amount_piasters: 8000,
            currency: 'EGP',
            status: RefundStatus.FAILED,
            attempt_count: 1,
            failure_reason: 'temporary_decline',
            refunded_at: null,
            failed_at: new Date('2026-12-02T22:00:00.000Z'),
            ...overrides,
        }) as Refund;

    const createPaymentEntity = (overrides: Partial<Payment> = {}): Payment =>
        ({
            id: 'pay-50',
            booking_id: 'bkg-50',
            provider_intent_id: 'pi_fallback_50',
            amount_piasters: 8000,
            currency: 'EGP',
            status: PaymentStatus.CAPTURED,
            ...overrides,
        }) as Payment;

    const expectFailure = async (
        fn: () => Promise<unknown>,
        expectedCode: ErrorCode,
        expectedGrpc: GrpcStatus,
        expectedMessage: string,
    ) => {
        try {
            await fn();
            fail('Expected RpcException');
        } catch (err) {
            expect(err).toBeInstanceOf(RpcException);
            expect((err as RpcException).getError()).toEqual({
                code: expectedGrpc,
                message: JSON.stringify({ code: expectedCode, message: expectedMessage }),
            });
        }
    };

    beforeEach(() => {
        txRefundRepoMock = {
            findOne: jest.fn().mockResolvedValue(createRefundEntity()),
            find: jest.fn().mockResolvedValue([]),
            save: jest.fn().mockImplementation(async (entity) => entity),
        };

        txPaymentRepoMock = {
            findOne: jest.fn().mockResolvedValue(createPaymentEntity()),
            update: jest.fn().mockResolvedValue({ affected: 1 }),
        };

        txAuditRepoMock = {
            create: jest.fn().mockImplementation((dto) => ({ ...dto })),
            save: jest.fn().mockImplementation(async (entity) => entity),
        };

        txManagerMock = {
            getRepository: jest.fn((entity: unknown) => {
                if (entity === Refund) return txRefundRepoMock;
                if (entity === Payment) return txPaymentRepoMock;
                if (entity === RefundAuditLog) return txAuditRepoMock;
                return txRefundRepoMock;
            }),
        };

        dataSourceMock = {
            transaction: jest.fn().mockImplementation(async (cb: (em: typeof txManagerMock) => Promise<any>) =>
                cb(txManagerMock),
            ),
        };

        outboxServiceMock = {
            emit: jest.fn().mockResolvedValue(undefined),
        };

        paymentProviderMock = {
            name: 'stripe',
            createRefund: jest.fn().mockResolvedValue({
                providerRefundId: 're_retry_50',
                status: 'REFUNDED',
                failureReason: null,
            }),
        };

        useCase = new RetryFailedRefundUseCase(
            dataSourceMock as unknown as DataSource,
            outboxServiceMock as unknown as OutboxService,
            paymentProviderMock as unknown as PaymentProvider,
        );
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    describe('validation & state guards', () => {
        it('should fail with VALIDATION_FAILED when refundId is empty or whitespace', async () => {
            await expectFailure(
                () => useCase.execute({ refundId: '   ' }),
                ErrorCode.VALIDATION_FAILED,
                GrpcStatus.INVALID_ARGUMENT,
                'Missing refundId.',
            );
            expect(dataSourceMock.transaction).not.toHaveBeenCalled();
        });

        it('should fail with REFUND_NOT_FOUND when refund does not exist', async () => {
            txRefundRepoMock.findOne.mockResolvedValueOnce(null);

            await expectFailure(
                () => useCase.execute({ refundId: 'ref-missing' }),
                ErrorCode.REFUND_NOT_FOUND,
                GrpcStatus.NOT_FOUND,
                'Refund record not found.',
            );
        });

        it('should fail with REFUND_INVALID_STATE when refund is already REFUNDED or in an unretryable state', async () => {
            txRefundRepoMock.findOne.mockResolvedValueOnce(
                createRefundEntity({ status: RefundStatus.REFUNDED }),
            );
            await expectFailure(
                () => useCase.execute(baseParams),
                ErrorCode.REFUND_INVALID_STATE,
                GrpcStatus.FAILED_PRECONDITION,
                'Refund is already completed and cannot be retried.',
            );

            txRefundRepoMock.findOne.mockResolvedValueOnce(
                createRefundEntity({ status: RefundStatus.PROCESSING }),
            );
            await expectFailure(
                () => useCase.execute(baseParams),
                ErrorCode.REFUND_INVALID_STATE,
                GrpcStatus.FAILED_PRECONDITION,
                'Refund in status "PROCESSING" cannot be retried.',
            );
        });

        it('should fail with NOT_FOUND when associated payment is missing', async () => {
            txPaymentRepoMock.findOne.mockResolvedValueOnce(null);

            await expectFailure(
                () => useCase.execute(baseParams),
                ErrorCode.NOT_FOUND,
                GrpcStatus.NOT_FOUND,
                'Associated payment not found.',
            );
        });
    });

    describe('retry execution & finalization', () => {
        it('should increment attempt count, retry via provider, mark payment REFUNDED on full refund, and emit payment.refund.completed', async () => {
            jest.useFakeTimers().setSystemTime(new Date('2026-12-02T23:57:00.000Z'));
            const refund = createRefundEntity({
                status: RefundStatus.PENDING,
                attempt_count: 1,
                provider_intent_id: null,
            });
            txRefundRepoMock.findOne
                .mockResolvedValueOnce(refund)
                .mockResolvedValueOnce(refund);
            txRefundRepoMock.find.mockResolvedValueOnce([
                { ...refund, status: RefundStatus.REFUNDED, amount_piasters: 8000 },
            ]);

            const res = await useCase.execute(baseParams);

            expect(paymentProviderMock.createRefund).toHaveBeenCalledWith({
                refundId: 'ref-50',
                paymentId: 'pay-50',
                bookingId: 'bkg-50',
                ticketId: 'tkt-50',
                providerIntentId: 'pi_fallback_50',
                amountPiasters: 8000,
                currency: 'EGP',
                idempotencyKey: 'refund-retry:ref-50:attempt:2',
                metadata: {
                    refundId: 'ref-50',
                    bookingId: 'bkg-50',
                    ticketId: 'tkt-50',
                    retryAttempt: '2',
                },
            });

            expect(txPaymentRepoMock.update).toHaveBeenCalledWith(
                { id: 'pay-50' },
                { status: PaymentStatus.REFUNDED },
            );

            expect(outboxServiceMock.emit).toHaveBeenCalledWith(
                txManagerMock,
                expect.objectContaining({
                    eventType: 'payment.refund.completed',
                    routingKey: 'payment.refund.completed',
                    aggregateType: 'refund',
                    aggregateId: 'ref-50',
                    payload: expect.objectContaining({
                        attemptCount: 2,
                        status: RefundStatus.REFUNDED,
                        providerRefundId: 're_retry_50',
                    }),
                    headers: { correlationId: 'corr-50' },
                }),
            );

            expect(res).toEqual({
                refundId: 'ref-50',
                status: RefundStatus.REFUNDED,
                attemptCount: 2,
                providerRefundId: 're_retry_50',
                failureReason: null,
            });
        });

        it('should set status PENDING when provider returns PENDING', async () => {
            paymentProviderMock.createRefund.mockResolvedValueOnce({
                providerRefundId: '',
                status: 'PENDING',
                failureReason: null,
            });

            const res = await useCase.execute({
                refundId: 'ref-50',
                actorType: undefined,
                actorId: undefined,
                note: undefined,
                correlationId: undefined,
            });

            expect(res.status).toBe(RefundStatus.PENDING);
            expect(res.providerRefundId).toBeNull();
            expect(txPaymentRepoMock.update).not.toHaveBeenCalled();
            expect(outboxServiceMock.emit).toHaveBeenCalledWith(
                txManagerMock,
                expect.objectContaining({
                    eventType: 'payment.refund.completed',
                    headers: { correlationId: 'bkg-50' },
                }),
            );
        });

        it('should set status FAILED and emit payment.refund.failed when provider returns FAILED or throws', async () => {
            paymentProviderMock.createRefund.mockResolvedValueOnce({
                providerRefundId: 're_partial_fail',
                status: 'FAILED',
                failureReason: 'insufficient_balance',
            });

            const res1 = await useCase.execute(baseParams);
            expect(res1.status).toBe(RefundStatus.FAILED);
            expect(res1.failureReason).toBe('insufficient_balance');
            expect(outboxServiceMock.emit).toHaveBeenCalledWith(
                txManagerMock,
                expect.objectContaining({
                    eventType: 'payment.refund.failed',
                    routingKey: 'payment.refund.failed',
                }),
            );

            paymentProviderMock.createRefund.mockRejectedValueOnce(new Error('network down'));
            const res2 = await useCase.execute(baseParams);
            expect(res2.status).toBe(RefundStatus.FAILED);
            expect(res2.failureReason).toBe('network down');
        });

        it('should return refund snapshot early if current record disappears during finalization tx', async () => {
            const refund = createRefundEntity({ attempt_count: 1 });
            txRefundRepoMock.findOne
                .mockResolvedValueOnce(refund)
                .mockResolvedValueOnce(null);

            const res = await useCase.execute(baseParams);

            expect(res).toEqual({
                refundId: 'ref-50',
                status: RefundStatus.PROCESSING,
                attemptCount: 2,
                providerRefundId: null,
                failureReason: null,
            });
            expect(outboxServiceMock.emit).not.toHaveBeenCalled();
        });
    });
});