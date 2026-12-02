import { PaymentTestDoubleService } from './payment-test-double.service';

describe('PaymentTestDoubleService', () => {
    let service: PaymentTestDoubleService;

    const baseInitiateInput = {
        booking_id: 'bkg-800',
        booking_reference: 'TRN-800',
        traveller_id: 'trv-800',
        idempotency_key: 'idem-800',
        amount_piasters: 12000,
        currency: 'EGP',
        expires_at: '2026-12-03T01:00:00.000Z',
        correlation_id: 'corr-800',
    };

    beforeEach(() => {
        service = new PaymentTestDoubleService();
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    describe('initiatePayment', () => {
        it('should create a new PENDING payment record and return formatted proto response', () => {
            const res = service.initiatePayment(baseInitiateInput);

            expect(res.payment_id).toEqual(expect.any(String));
            expect(res.payment_id.length).toBeGreaterThan(0);

            const compactId = res.payment_id.replace(/-/g, '').slice(0, 16);
            expect(res).toEqual({
                payment_id: res.payment_id,
                provider_intent_id: `pi_mock_${compactId}`,
                status: 'PENDING',
                checkout_url: `https://mock-pay.enr.gov.eg/checkout/pi_mock_${compactId}`,
                expires_at: '2026-12-03T01:00:00.000Z',
            });
        });

        it('should return existing payment on idempotent hit with the same idempotency_key', () => {
            const first = service.initiatePayment(baseInitiateInput);
            const second = service.initiatePayment({
                ...baseInitiateInput,
                amount_piasters: 99999,
            });

            expect(second).toEqual(first);
        });

        it('should default currency to EGP when currency input is empty', () => {
            const res = service.initiatePayment({
                ...baseInitiateInput,
                idempotency_key: 'idem-default-currency',
                currency: '',
            });

            expect(res.status).toBe('PENDING');
            expect(res.payment_id).toEqual(expect.any(String));
        });
    });

    describe('cancelPayment', () => {
        it('should return NOT_FOUND when no payment exists for booking_id', () => {
            const res = service.cancelPayment({
                booking_id: 'bkg-unknown',
                payment_id: 'pay-unknown',
            });

            expect(res).toEqual({
                payment_id: 'pay-unknown',
                status: 'NOT_FOUND',
                already_captured: false,
                captured_at: '',
            });
        });

        it('should return empty payment_id on NOT_FOUND when payment_id is omitted', () => {
            const res = service.cancelPayment({
                booking_id: 'bkg-unknown',
            });

            expect(res).toEqual({
                payment_id: '',
                status: 'NOT_FOUND',
                already_captured: false,
                captured_at: '',
            });
        });

        it('should cancel a pending payment normally', () => {
            const initiated = service.initiatePayment(baseInitiateInput);

            const res = service.cancelPayment({
                booking_id: 'bkg-800',
                payment_id: initiated.payment_id,
                reason: 'USER_REQUEST',
            });

            expect(res).toEqual({
                payment_id: initiated.payment_id,
                status: 'CANCELLED',
                already_captured: false,
                captured_at: '',
            });
        });

        it('should simulate late capture (BR-36) when reason is SIMULATE_LATE_CAPTURE and preserve capturedAt on subsequent calls', () => {
            jest.useFakeTimers().setSystemTime(new Date('2026-12-02T23:45:00.000Z'));
            const initiated = service.initiatePayment(baseInitiateInput);

            const firstCancel = service.cancelPayment({
                booking_id: 'bkg-800',
                reason: 'SIMULATE_LATE_CAPTURE',
            });

            expect(firstCancel).toEqual({
                payment_id: initiated.payment_id,
                status: 'ALREADY_CAPTURED',
                already_captured: true,
                captured_at: '2026-12-02T23:45:00.000Z',
            });

            // Advance time and cancel again -> status is already CAPTURED and capturedAt stays unchanged
            jest.advanceTimersByTime(60_000);
            const secondCancel = service.cancelPayment({
                booking_id: 'bkg-800',
            });

            expect(secondCancel).toEqual({
                payment_id: initiated.payment_id,
                status: 'ALREADY_CAPTURED',
                already_captured: true,
                captured_at: '2026-12-02T23:45:00.000Z',
            });
        });

        it('should simulate late capture (BR-36) when amount_piasters modulo 100 equals 99', () => {
            jest.useFakeTimers().setSystemTime(new Date('2026-12-02T23:50:00.000Z'));
            const initiated = service.initiatePayment({
                ...baseInitiateInput,
                booking_id: 'bkg-99',
                idempotency_key: 'idem-99',
                amount_piasters: 2599,
            });

            const res = service.cancelPayment({
                booking_id: 'bkg-99',
            });

            expect(res).toEqual({
                payment_id: initiated.payment_id,
                status: 'ALREADY_CAPTURED',
                already_captured: true,
                captured_at: '2026-12-02T23:50:00.000Z',
            });
        });
    });
});