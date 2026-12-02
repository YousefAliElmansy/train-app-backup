import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { DataSource } from 'typeorm';
import { OutboxService } from 'libs/outbox/src';
import { ErrorCode } from '@app/common';
import { Payment, PaymentStatus } from '../entities/payment.entity';
import { Refund, RefundStatus } from '../entities/refund.entity';
import { RefundActorType, RefundAuditLog } from '../entities/refund-audit-log.entity';
import { PaymentProvider } from '../providers/payment-provider.interface';
import { CreateRefundParams, CreateRefundUseCase } from './create-refund.use-case';

describe('CreateRefundUseCase', () => {
    let useCase: CreateRefundUseCase;
    let dataSourceMock: {
        transaction: jest.Mock;
        getRepository: jest.Mock;
    };
    let outboxServiceMock: { emit: jest.Mock };
    let paymentProviderMock: {
        name: 'stripe' | 'test-double';
        createRefund: jest.Mock;
    };

    let topRefundRepoMock: { findOne: jest.Mock };
    let txPaymentRepoMock: { findOne: jest.Mock; update: jest.Mock };
    let txRefundRepoMock: {
        findOne: jest.Mock;
        find: jest.Mock;
        create: jest.Mock;
        save: jest.Mock;
    };
    let txAuditRepoMock: { create: jest.Mock; save: jest.Mock };
    let txManagerMock: { getRepository: jest.Mock };

    const baseParams: CreateRefundParams = {
        idempotencyKey: 'ref-key-1',
        paymentId: 'pay-1',
        bookingId: 'bkg-1',
        ticketId: 'tkt-1',
        travellerId: 'trv-1',
        providerIntentId: 'pi_1',
        amountPiasters: 5000,
        currency: 'egp',
        outcomeCode: 'PARTIAL_REFUND',
        reason: 'ticket_cancelled',
        actorType: RefundActorType.SYSTEM,
        actorId: 'admin-1',
        correlationId: 'corr-1',
    };

    const createPayment = (overrides: Partial<Payment> = {}): Payment =>
        ({
            id: 'pay-1',
            booking_id: 'bkg-1',
            traveller_id: 'trv-1',
            provider: 'stripe',
            provider_intent_id: 'pi_1',
            amount_piasters: 10000,
            currency: 'EGP',
            status: PaymentStatus.CAPTURED,
            ...overrides,
        }) as Payment;

    const createRefundEntity = (overrides: Partial<Refund> = {}): Refund =>
        ({
            id: 'ref-100',
            idempotency_key: 'ref-key-1',
            payment_id: 'pay-1',
            booking_id: 'bkg-1',
            ticket_id: 'tkt-1',
            traveller_id: 'trv-1',
            provider: 'stripe',
            provider_intent_id: 'pi_1',
            provider_refund_id: null,
            amount_piasters: 5000,
            currency: 'EGP',
            outcome_code: 'PARTIAL_REFUND',
            reason: 'ticket_cancelled',
            status: RefundStatus.PROCESSING,
            attempt_count: 1,
            failure_reason: null,
            refunded_at: null,
            failed_at: null,
            ...overrides,
        }) as Refund;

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
        topRefundRepoMock = {
            findOne: jest.fn().mockResolvedValue(null),
        };

        txPaymentRepoMock = {
            findOne: jest.fn().mockResolvedValue(createPayment()),
            update: jest.fn().mockResolvedValue({ affected: 1 }),
        };

        txRefundRepoMock = {
            findOne: jest.fn().mockImplementation(async () => createRefundEntity()),
            find: jest.fn().mockResolvedValue([]),
            create: jest.fn().mockImplementation((dto) => createRefundEntity(dto)),
            save: jest.fn().mockImplementation(async (entity) => entity),
        };

        txAuditRepoMock = {
            create: jest.fn().mockImplementation((dto) => ({ ...dto })),
            save: jest.fn().mockImplementation(async (entity) => entity),
        };

        txManagerMock = {
            getRepository: jest.fn((entity: unknown) => {
                if (entity === Payment) return txPaymentRepoMock;
                if (entity === Refund) return txRefundRepoMock;
                if (entity === RefundAuditLog) return txAuditRepoMock;
                return topRefundRepoMock;
            }),
        };

        let txCallCount = 0;
        dataSourceMock = {
            getRepository: jest.fn((entity: unknown) => {
                if (entity === Refund) return topRefundRepoMock;
                return txPaymentRepoMock;
            }),
            transaction: jest.fn().mockImplementation(async (cb: (em: typeof txManagerMock) => Promise<any>) => {
                txCallCount += 1;
                return cb(txManagerMock);
            }),
        };
        void txCallCount;

        outboxServiceMock = {
            emit: jest.fn().mockResolvedValue(undefined),
        };

        paymentProviderMock = {
            name: 'stripe',
            createRefund: jest.fn().mockResolvedValue({
                providerRefundId: 're_123',
                status: 'REFUNDED',
                failureReason: null,
            }),
        };

        useCase = new CreateRefundUseCase(
            dataSourceMock as unknown as DataSource,
            outboxServiceMock as unknown as OutboxService,
            paymentProviderMock as unknown as PaymentProvider,
        );
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    describe('validation & idempotency', () => {
        it('should fail with VALIDATION_FAILED when parameters are invalid', async () => {
            await expectFailure(
                () => useCase.execute({ ...baseParams, idempotencyKey: '   ' }),
                ErrorCode.VALIDATION_FAILED,
                GrpcStatus.INVALID_ARGUMENT,
                'Invalid refund parameters.',
            );
            await expectFailure(
                () => useCase.execute({ ...baseParams, bookingId: '' }),
                ErrorCode.VALIDATION_FAILED,
                GrpcStatus.INVALID_ARGUMENT,
                'Invalid refund parameters.',
            );
            await expectFailure(
                () => useCase.execute({ ...baseParams, amountPiasters: 0 }),
                ErrorCode.VALIDATION_FAILED,
                GrpcStatus.INVALID_ARGUMENT,
                'Invalid refund parameters.',
            );
            await expectFailure(
                () => useCase.execute({ ...baseParams, amountPiasters: 10.5 }),
                ErrorCode.VALIDATION_FAILED,
                GrpcStatus.INVALID_ARGUMENT,
                'Invalid refund parameters.',
            );
        });

        it('should return existing refund with alreadyProcessed=true when idempotency key already exists', async () => {
            topRefundRepoMock.findOne.mockResolvedValueOnce(
                createRefundEntity({
                    id: 'ref-existing',
                    status: RefundStatus.REFUNDED,
                    provider_refund_id: 're_existing',
                    amount_piasters: 2500,
                }),
            );

            const res = await useCase.execute(baseParams);

            expect(res).toEqual({
                refundId: 'ref-existing',
                status: RefundStatus.REFUNDED,
                providerRefundId: 're_existing',
                amountPiasters: 2500,
                alreadyProcessed: true,
            });
            expect(dataSourceMock.transaction).not.toHaveBeenCalled();
            expect(paymentProviderMock.createRefund).not.toHaveBeenCalled();
        });
    });

    describe('payment & limit checks', () => {
        it('should fail with NOT_FOUND when payment cannot be found by paymentId or bookingId', async () => {
            txPaymentRepoMock.findOne.mockResolvedValueOnce(null);

            await expectFailure(
                () => useCase.execute(baseParams),
                ErrorCode.NOT_FOUND,
                GrpcStatus.NOT_FOUND,
                'Payment record not found.',
            );

            txPaymentRepoMock.findOne.mockResolvedValueOnce(null);
            await expectFailure(
                () => useCase.execute({ ...baseParams, paymentId: null }),
                ErrorCode.NOT_FOUND,
                GrpcStatus.NOT_FOUND,
                'Payment record not found.',
            );
            expect(txPaymentRepoMock.findOne).toHaveBeenLastCalledWith({
                where: { booking_id: 'bkg-1' },
                order: { created_at: 'DESC' },
            });
        });

        it('should fail with REFUND_NOT_ALLOWED when payment is neither CAPTURED nor REFUNDED', async () => {
            txPaymentRepoMock.findOne.mockResolvedValueOnce(
                createPayment({ status: PaymentStatus.PENDING }),
            );

            await expectFailure(
                () => useCase.execute(baseParams),
                ErrorCode.REFUND_NOT_ALLOWED,
                GrpcStatus.FAILED_PRECONDITION,
                'Payment status PENDING does not allow refunds.',
            );
        });

        it('should fail with REFUND_LIMIT_EXCEEDED when total refunded + requested exceeds payment amount', async () => {
            txPaymentRepoMock.findOne.mockResolvedValueOnce(
                createPayment({ amount_piasters: 10000, status: PaymentStatus.CAPTURED }),
            );
            txRefundRepoMock.find.mockResolvedValueOnce([
                createRefundEntity({ amount_piasters: 6000, status: RefundStatus.REFUNDED }),
            ]);

            await expectFailure(
                () => useCase.execute({ ...baseParams, amountPiasters: 5000 }),
                ErrorCode.REFUND_LIMIT_EXCEEDED,
                GrpcStatus.FAILED_PRECONDITION,
                'Refund amount exceeds captured payment amount.',
            );
        });
    });

    describe('refund execution & finalization', () => {
        it('should execute refund, mark payment REFUNDED on full refund, write audit logs, and emit payment.refund.completed', async () => {
            jest.useFakeTimers().setSystemTime(new Date('2026-12-02T23:54:00.000Z'));
            txPaymentRepoMock.findOne.mockResolvedValueOnce(
                createPayment({ amount_piasters: 5000, status: PaymentStatus.CAPTURED }),
            );
            txRefundRepoMock.find
                .mockResolvedValueOnce([]) // existing committed refunds
                .mockResolvedValueOnce([createRefundEntity({ amount_piasters: 5000, status: RefundStatus.REFUNDED })]); // total refunded

            const res = await useCase.execute(baseParams);

            expect(paymentProviderMock.createRefund).toHaveBeenCalledWith({
                refundId: 'ref-100',
                paymentId: 'pay-1',
                bookingId: 'bkg-1',
                ticketId: 'tkt-1',
                providerIntentId: 'pi_1',
                amountPiasters: 5000,
                currency: 'EGP',
                idempotencyKey: 'refund:ref-key-1',
                metadata: {
                    refundId: 'ref-100',
                    bookingId: 'bkg-1',
                    ticketId: 'tkt-1',
                },
            });

            expect(txPaymentRepoMock.update).toHaveBeenCalledWith(
                { id: 'pay-1' },
                { status: PaymentStatus.REFUNDED },
            );

            expect(outboxServiceMock.emit).toHaveBeenCalledWith(
                txManagerMock,
                expect.objectContaining({
                    eventType: 'payment.refund.completed',
                    routingKey: 'payment.refund.completed',
                    aggregateType: 'refund',
                    aggregateId: 'ref-100',
                    headers: { correlationId: 'corr-1' },
                }),
            );

            expect(res).toEqual({
                refundId: 'ref-100',
                status: RefundStatus.REFUNDED,
                providerRefundId: 're_123',
                amountPiasters: 5000,
                alreadyProcessed: false,
            });
        });

        it('should set status PENDING when provider returns PENDING', async () => {
            paymentProviderMock.createRefund.mockResolvedValueOnce({
                providerRefundId: 're_pending',
                status: 'PENDING',
                failureReason: null,
            });

            const res = await useCase.execute(baseParams);

            expect(res.status).toBe(RefundStatus.PENDING);
            expect(res.providerRefundId).toBe('re_pending');
            expect(txPaymentRepoMock.update).not.toHaveBeenCalled();
            expect(outboxServiceMock.emit).toHaveBeenCalledWith(
                txManagerMock,
                expect.objectContaining({ eventType: 'payment.refund.completed' }),
            );
        });

        it('should set status FAILED and emit payment.refund.failed when provider returns FAILED or throws', async () => {
            paymentProviderMock.createRefund.mockResolvedValueOnce({
                providerRefundId: null,
                status: 'FAILED',
                failureReason: 'Charge already refunded',
            });

            const res1 = await useCase.execute({ ...baseParams, correlationId: undefined });
            expect(res1.status).toBe(RefundStatus.FAILED);
            expect(outboxServiceMock.emit).toHaveBeenCalledWith(
                txManagerMock,
                expect.objectContaining({
                    eventType: 'payment.refund.failed',
                    routingKey: 'payment.refund.failed',
                    headers: { correlationId: 'bkg-1' },
                }),
            );

            paymentProviderMock.createRefund.mockRejectedValueOnce(new Error('Stripe timeout'));
            const res2 = await useCase.execute({ ...baseParams, idempotencyKey: 'ref-key-2' });
            expect(res2.status).toBe(RefundStatus.FAILED);
            expect(txAuditRepoMock.save).toHaveBeenCalledWith(
                expect.objectContaining({
                    to_status: RefundStatus.FAILED,
                    note: 'Stripe timeout',
                }),
            );
        });

        it('should return prepared refund early if currentRefund disappears before finalization tx', async () => {
            txRefundRepoMock.findOne
                .mockResolvedValueOnce(createRefundEntity())
                .mockResolvedValueOnce(null);

            const res = await useCase.execute(baseParams);

            expect(res).toEqual({
                refundId: 'ref-100',
                status: RefundStatus.PROCESSING,
                providerRefundId: null,
                amountPiasters: 5000,
                alreadyProcessed: false,
            });
            expect(outboxServiceMock.emit).not.toHaveBeenCalled();
        });
    });
});