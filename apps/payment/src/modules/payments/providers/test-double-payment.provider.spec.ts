import {
    CancelPaymentIntentInput,
    CreatePaymentIntentInput,
    CreateRefundInput,
} from './payment-provider.interface';
import { TestDoublePaymentProvider } from './test-double-payment.provider';

describe('TestDoublePaymentProvider', () => {
    let provider: TestDoublePaymentProvider;

    beforeEach(() => {
        provider = new TestDoublePaymentProvider();
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('should expose provider name as test-double', () => {
        expect(provider.name).toBe('test-double');
    });

    describe('createPaymentIntent', () => {
        it('should build deterministic mock providerIntentId, clientSecret, and checkoutUrl from paymentId', async () => {
            const input: CreatePaymentIntentInput = {
                paymentId: 'pay-1234-5678-90ab-cdef',
                bookingId: 'bkg-1',
                bookingReference: 'TRN-100',
                travellerId: 'trv-1',
                amountPiasters: 10000,
                currency: 'EGP',
                idempotencyKey: 'idem-1',
                expiresAt: ''
            };

            const result = await provider.createPaymentIntent(input);

            const expectedSuffix = 'pay1234567890abc';
            expect(result).toEqual({
                provider: 'test-double',
                providerIntentId: `pi_mock_${expectedSuffix}`,
                clientSecret: `seti_mock_secret_${expectedSuffix}`,
                checkoutUrl: `https://mock-pay.enr.gov.eg/checkout/pi_mock_${expectedSuffix}`,
                status: 'PENDING',
                requiresAction: false,
                declineCode: null,
            });
        });
    });

    describe('cancelPaymentIntent', () => {
        const baseCancelInput: CancelPaymentIntentInput = {
            paymentId: 'pay-1',
            bookingId: 'bkg-1',
            providerIntentId: 'pi_mock_1',
            reason: 'USER_CANCELLED',
            amountPiasters: 5000,
        };

        it('should cancel normally when no late capture condition is triggered', async () => {
            const result = await provider.cancelPaymentIntent(baseCancelInput);

            expect(result).toEqual({
                cancelled: true,
                alreadyCaptured: false,
            });
        });

        it('should simulate late capture when reason is SIMULATE_LATE_CAPTURE', async () => {
            jest.useFakeTimers().setSystemTime(new Date('2026-12-02T21:30:00.000Z'));

            const result = await provider.cancelPaymentIntent({
                ...baseCancelInput,
                reason: 'SIMULATE_LATE_CAPTURE',
            });

            expect(result).toEqual({
                cancelled: false,
                alreadyCaptured: true,
                capturedAt: new Date('2026-12-02T21:30:00.000Z'),
            });
        });

        it('should simulate late capture when amountPiasters modulo 100 equals 99', async () => {
            jest.useFakeTimers().setSystemTime(new Date('2026-12-02T21:35:00.000Z'));

            const result = await provider.cancelPaymentIntent({
                ...baseCancelInput,
                amountPiasters: 1299,
            });

            expect(result).toEqual({
                cancelled: false,
                alreadyCaptured: true,
                capturedAt: new Date('2026-12-02T21:35:00.000Z'),
            });
        });
    });

    describe('createRefund', () => {
        const baseRefundInput: CreateRefundInput = {
            refundId: 'ref-abcd-efgh-ijkl',
            paymentId: 'pay-1',
            bookingId: 'bkg-1',
            providerIntentId: 'pi_mock_1',
            amountPiasters: 3000,
            idempotencyKey: 'idem-ref-1',
            currency: ''
        };

        it('should return REFUNDED with deterministic providerRefundId by default', async () => {
            const result = await provider.createRefund(baseRefundInput);

            expect(result).toEqual({
                provider: 'test-double',
                providerRefundId: 're_mock_refabcdefghijkl',
                status: 'REFUNDED',
                failureReason: null,
            });
        });

        it('should simulate refund failure when metadata.simulateFailure is "true"', async () => {
            const result = await provider.createRefund({
                ...baseRefundInput,
                metadata: { simulateFailure: 'true' },
            });

            expect(result).toEqual({
                provider: 'test-double',
                providerRefundId: 're_mock_refabcdefghijkl',
                status: 'FAILED',
                failureReason: 'Simulated refund failure in test-double provider',
            });
        });

        it('should simulate refund failure when amountPiasters modulo 100 equals 98', async () => {
            const result = await provider.createRefund({
                ...baseRefundInput,
                amountPiasters: 498,
            });

            expect(result).toEqual({
                provider: 'test-double',
                providerRefundId: 're_mock_refabcdefghijkl',
                status: 'FAILED',
                failureReason: 'Simulated refund failure in test-double provider',
            });
        });
    });
});