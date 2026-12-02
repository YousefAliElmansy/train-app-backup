import {
    CancelPaymentIntentInput,
    CancelPaymentIntentResult,
    CreatePaymentIntentInput,
    CreatePaymentIntentResult,
    CreateRefundInput,
    CreateRefundResult,
    PAYMENT_PROVIDER,
    PaymentProvider,
} from './payment-provider.interface';

describe('payment-provider.interface', () => {
    it('should define PAYMENT_PROVIDER as a unique Symbol', () => {
        expect(typeof PAYMENT_PROVIDER).toBe('symbol');
        expect(Symbol('PAYMENT_PROVIDER')).not.toBe(PAYMENT_PROVIDER);
    });

    it('should satisfy PaymentProvider contract across inputs and results', async () => {
        const provider: PaymentProvider = {
            name: 'test-double',
            createPaymentIntent: async (
                _input: CreatePaymentIntentInput,
            ): Promise<CreatePaymentIntentResult> => ({
                provider: 'test-double',
                providerIntentId: 'pi_1',
                clientSecret: null,
                checkoutUrl: 'https://example.test/checkout',
                status: 'PENDING',
                requiresAction: false,
                declineCode: null,
            }),
            cancelPaymentIntent: async (
                _input: CancelPaymentIntentInput,
            ): Promise<CancelPaymentIntentResult> => ({
                cancelled: true,
                alreadyCaptured: false,
            }),
            createRefund: async (_input: CreateRefundInput): Promise<CreateRefundResult> => ({
                provider: 'test-double',
                providerRefundId: 're_1',
                status: 'REFUNDED',
                failureReason: null,
            }),
        };

        const intentRes = await provider.createPaymentIntent({
            paymentId: 'pay-1',
            bookingId: 'bkg-1',
            bookingReference: 'TRN-1',
            travellerId: 'trv-1',
            idempotencyKey: 'idem-1',
            amountPiasters: 5000,
            currency: 'EGP',
            expiresAt: '2026-12-03T00:00:00.000Z',
        });

        const cancelRes = await provider.cancelPaymentIntent({
            paymentId: 'pay-1',
            bookingId: 'bkg-1',
            providerIntentId: 'pi_1',
            amountPiasters: 5000,
        });

        const refundRes = await provider.createRefund({
            refundId: 'ref-1',
            paymentId: 'pay-1',
            bookingId: 'bkg-1',
            providerIntentId: 'pi_1',
            amountPiasters: 5000,
            currency: 'EGP',
            idempotencyKey: 'idem-ref-1',
        });

        expect(intentRes.status).toBe('PENDING');
        expect(cancelRes.cancelled).toBe(true);
        expect(refundRes.status).toBe('REFUNDED');
    });
});