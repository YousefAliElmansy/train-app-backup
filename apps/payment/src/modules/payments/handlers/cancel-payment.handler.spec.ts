import { DataSource, EntityManager, Repository } from 'typeorm';
import { Payment, PaymentStatus } from '../entities/payment.entity';
import { PaymentProvider } from '../providers/payment-provider.interface';
import { PaymentOutboxPublisher } from '../services/payment-outbox.publisher';
import { CancelPaymentCommand, CancelPaymentHandler } from './cancel-payment.handler';

describe('CancelPaymentHandler', () => {
    let handler: CancelPaymentHandler;
    let paymentRepoMock: {
        findOne: jest.Mock;
        save: jest.Mock;
    };
    let providerMock: {
        cancelPaymentIntent: jest.Mock;
    };
    let managerMock: {
        save: jest.Mock;
    };
    let dataSourceMock: {
        transaction: jest.Mock;
    };
    let outboxPublisherMock: {
        publish: jest.Mock;
    };

    const baseCommand: CancelPaymentCommand = {
        booking_id: 'bkg-100',
        payment_id: 'pay-200',
        reason: 'USER_CANCELLED',
        correlation_id: 'corr-100',
    };

    const createPayment = (overrides: Partial<Payment> = {}): Payment =>
        ({
            id: 'pay-200',
            booking_id: 'bkg-100',
            provider_intent_id: 'pi_test_123',
            amount_piasters: 50000,
            status: PaymentStatus.PENDING,
            captured_at: null,
            cancelled_at: null,
            ...overrides,
        }) as Payment;

    beforeEach(() => {
        paymentRepoMock = {
            findOne: jest.fn(),
            save: jest.fn().mockImplementation(async (entity) => entity),
        };

        providerMock = {
            cancelPaymentIntent: jest.fn().mockResolvedValue({
                alreadyCaptured: false,
                capturedAt: undefined,
            }),
        };

        managerMock = {
            save: jest.fn().mockImplementation(async (_Entity, entity) => entity),
        };

        dataSourceMock = {
            transaction: jest.fn().mockImplementation(async (cb: (mgr: typeof managerMock) => Promise<any>) =>
                cb(managerMock),
            ),
        };

        outboxPublisherMock = {
            publish: jest.fn().mockResolvedValue(undefined),
        };

        handler = new CancelPaymentHandler(
            paymentRepoMock as unknown as Repository<Payment>,
            providerMock as unknown as PaymentProvider,
            dataSourceMock as unknown as DataSource,
            outboxPublisherMock as unknown as PaymentOutboxPublisher,
        );
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('should return NOT_FOUND when payment cannot be found by payment_id or booking_id', async () => {
        paymentRepoMock.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(null);

        const result = await handler.execute({
            booking_id: 'bkg-missing',
            payment_id: 'pay-missing',
        });

        expect(paymentRepoMock.findOne).toHaveBeenNthCalledWith(1, {
            where: { id: 'pay-missing' },
        });
        expect(paymentRepoMock.findOne).toHaveBeenNthCalledWith(2, {
            where: { booking_id: 'bkg-missing' },
            order: { created_at: 'DESC' },
        });
        expect(result).toEqual({
            payment_id: 'pay-missing',
            status: 'NOT_FOUND',
            already_captured: false,
            captured_at: '',
        });
        expect(providerMock.cancelPaymentIntent).not.toHaveBeenCalled();
    });

    it('should fall back to latest payment by booking_id when payment_id is omitted or not found', async () => {
        const latestPayment = createPayment({ id: 'pay-latest' });
        paymentRepoMock.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(latestPayment);

        const result = await handler.execute({
            booking_id: 'bkg-100',
            payment_id: 'pay-old',
        });

        expect(result.payment_id).toBe('pay-latest');
        expect(result.status).toBe('CANCELLED');
    });

    it('should return ALREADY_CAPTURED and populate missing captured_at when payment is CAPTURED or REFUNDED', async () => {
        const capturedPayment = createPayment({
            status: PaymentStatus.CAPTURED,
            captured_at: null,
        });
        paymentRepoMock.findOne.mockResolvedValueOnce(capturedPayment);

        const result = await handler.execute(baseCommand);

        expect(paymentRepoMock.save).toHaveBeenCalledWith(capturedPayment);
        expect(capturedPayment.captured_at).toBeInstanceOf(Date);
        expect(result).toEqual({
            payment_id: 'pay-200',
            status: 'ALREADY_CAPTURED',
            already_captured: true,
            captured_at: capturedPayment.captured_at!.toISOString(),
        });
        expect(providerMock.cancelPaymentIntent).not.toHaveBeenCalled();
    });

    it('should preserve existing captured_at without extra save when payment is REFUNDED and already has captured_at', async () => {
        const fixedCapturedAt = new Date('2026-12-01T10:30:00.000Z');
        const refundedPayment = createPayment({
            status: PaymentStatus.REFUNDED,
            captured_at: fixedCapturedAt,
        });
        paymentRepoMock.findOne.mockResolvedValueOnce(refundedPayment);

        const result = await handler.execute(baseCommand);

        expect(paymentRepoMock.save).not.toHaveBeenCalled();
        expect(result).toEqual({
            payment_id: 'pay-200',
            status: 'ALREADY_CAPTURED',
            already_captured: true,
            captured_at: '2026-12-01T10:30:00.000Z',
        });
    });

    it('should return CANCELLED immediately without calling provider if payment is already CANCELLED', async () => {
        paymentRepoMock.findOne.mockResolvedValueOnce(
            createPayment({ status: PaymentStatus.CANCELLED }),
        );

        const result = await handler.execute(baseCommand);

        expect(result).toEqual({
            payment_id: 'pay-200',
            status: 'CANCELLED',
            already_captured: false,
            captured_at: '',
        });
        expect(providerMock.cancelPaymentIntent).not.toHaveBeenCalled();
        expect(dataSourceMock.transaction).not.toHaveBeenCalled();
    });

    it('should mark payment CAPTURED and publish payment.late_capture_detected when provider reports alreadyCaptured', async () => {
        const lateCapturedAt = new Date('2026-12-02T12:00:00.000Z');
        const pendingPayment = createPayment({ status: PaymentStatus.PENDING });
        paymentRepoMock.findOne.mockResolvedValueOnce(pendingPayment);
        providerMock.cancelPaymentIntent.mockResolvedValueOnce({
            alreadyCaptured: true,
            capturedAt: lateCapturedAt,
        });

        const result = await handler.execute(baseCommand);

        expect(providerMock.cancelPaymentIntent).toHaveBeenCalledWith({
            paymentId: 'pay-200',
            bookingId: 'bkg-100',
            providerIntentId: 'pi_test_123',
            reason: 'USER_CANCELLED',
            amountPiasters: 50000,
        });
        expect(managerMock.save).toHaveBeenCalledWith(
            Payment,
            expect.objectContaining({
                status: PaymentStatus.CAPTURED,
                captured_at: lateCapturedAt,
            }),
        );
        expect(outboxPublisherMock.publish).toHaveBeenCalledWith(
            managerMock as unknown as EntityManager,
            pendingPayment,
            'payment.late_capture_detected',
            'payment.payment.late_capture_detected',
            'corr-100',
            'pay-200',
            { reason: 'USER_CANCELLED' },
        );
        expect(result).toEqual({
            payment_id: 'pay-200',
            status: 'ALREADY_CAPTURED',
            already_captured: true,
            captured_at: '2026-12-02T12:00:00.000Z',
        });
    });

    it('should cancel payment inside a transaction, publish payment.cancelled, and default correlation_id and reason', async () => {
        jest.useFakeTimers().setSystemTime(new Date('2026-12-02T14:15:00.000Z'));
        const pendingPayment = createPayment({ status: PaymentStatus.PENDING });
        paymentRepoMock.findOne.mockResolvedValueOnce(pendingPayment);

        const result = await handler.execute({
            booking_id: 'bkg-100',
            payment_id: 'pay-200',
        });

        expect(managerMock.save).toHaveBeenCalledWith(
            Payment,
            expect.objectContaining({
                status: PaymentStatus.CANCELLED,
                cancelled_at: new Date('2026-12-02T14:15:00.000Z'),
            }),
        );
        expect(outboxPublisherMock.publish).toHaveBeenCalledWith(
            managerMock as unknown as EntityManager,
            pendingPayment,
            'payment.cancelled',
            'payment.payment.cancelled',
            'bkg-100',
            'pay-200',
            { reason: 'CANCELLED' },
        );
        expect(result).toEqual({
            payment_id: 'pay-200',
            status: 'CANCELLED',
            already_captured: false,
            captured_at: '',
        });
    });
});