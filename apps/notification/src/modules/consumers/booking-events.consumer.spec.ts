import { Logger } from '@nestjs/common';
import { RmqContext } from '@nestjs/microservices';
import { DataSource } from 'typeorm';
import { MailService } from '../mail/mail.service';
import { BookingEventsConsumer } from './booking-events.consumer';

describe('BookingEventsConsumer', () => {
    let consumer: BookingEventsConsumer;
    let dataSourceMock: { query: jest.Mock };
    let mailServiceMock: { sendBookingConfirmation: jest.Mock };
    let channelMock: { ack: jest.Mock; nack: jest.Mock };
    let originalMsgMock: { properties?: { messageId?: string } };
    let rmqContextMock: RmqContext;

    const validEventId = '11111111-1111-4111-8111-111111111111';
    const validBookingId = '22222222-2222-4222-8222-222222222222';

    const createEnvelope = (overrides: Record<string, any> = {}) => ({
        eventId: validEventId,
        eventType: 'booking.confirmed',
        payload: {
            bookingId: validBookingId,
            bookingReference: 'ENR-905-A1',
            email: 'yousef@example.com',
            amountPiasters: 35050,
            currency: 'EGP',
            tickets: [{ ticketNumber: 'TKT-001' }],
        },
        ...overrides,
    });

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

        dataSourceMock = {
            query: jest.fn().mockResolvedValue([]),
        };

        mailServiceMock = {
            sendBookingConfirmation: jest.fn().mockResolvedValue(undefined),
        };

        channelMock = {
            ack: jest.fn(),
            nack: jest.fn(),
        };

        originalMsgMock = {
            properties: { messageId: validEventId },
        };

        rmqContextMock = {
            getChannelRef: jest.fn().mockReturnValue(channelMock),
            getMessage: jest.fn().mockReturnValue(originalMsgMock),
        } as unknown as RmqContext;

        consumer = new BookingEventsConsumer(
            dataSourceMock as unknown as DataSource,
            mailServiceMock as unknown as MailService,
        );
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('should parse envelope, format amount in EGP, send confirmation email, mark event processed, and ack', async () => {
        const envelope = createEnvelope();

        await consumer.handleBookingConfirmed(envelope, rmqContextMock);

        expect(dataSourceMock.query).toHaveBeenNthCalledWith(
            1,
            `SELECT event_id FROM processed_events WHERE event_id = $1::uuid AND handler_name = $2 LIMIT 1`,
            [validEventId, 'BookingEventsConsumer'],
        );
        expect(mailServiceMock.sendBookingConfirmation).toHaveBeenCalledWith({
            to: 'yousef@example.com',
            bookingReference: 'ENR-905-A1',
            bookingId: validBookingId,
            amountEgp: '350.50',
            currency: 'EGP',
            tickets: [{ ticketNumber: 'TKT-001' }],
        });
        expect(dataSourceMock.query).toHaveBeenNthCalledWith(
            2,
            `INSERT INTO processed_events (event_id, handler_name)
       VALUES ($1::uuid, $2)
       ON CONFLICT (event_id, handler_name) DO NOTHING`,
            [validEventId, 'BookingEventsConsumer'],
        );
        expect(channelMock.ack).toHaveBeenCalledWith(originalMsgMock);
        expect(channelMock.nack).not.toHaveBeenCalled();
    });

    it('should parse stringified JSON payload and fallback to messageId, travellerEmail, and default values', async () => {
        const fallbackEventId = '33333333-3333-4333-8333-333333333333';
        originalMsgMock = { properties: { messageId: fallbackEventId } };
        rmqContextMock = {
            getChannelRef: jest.fn().mockReturnValue(channelMock),
            getMessage: jest.fn().mockReturnValue(originalMsgMock),
        } as unknown as RmqContext;

        const rawJson = JSON.stringify({
            bookingId: validBookingId,
            travellerEmail: 'traveller@example.com',
        });

        await consumer.handleBookingConfirmed(rawJson as any, rmqContextMock);

        expect(mailServiceMock.sendBookingConfirmation).toHaveBeenCalledWith({
            to: 'traveller@example.com',
            bookingReference: validBookingId,
            bookingId: validBookingId,
            amountEgp: '0.00',
            currency: 'EGP',
            tickets: [],
        });
        expect(dataSourceMock.query).toHaveBeenNthCalledWith(
            2,
            expect.stringContaining('INSERT INTO processed_events'),
            [fallbackEventId, 'BookingEventsConsumer'],
        );
        expect(channelMock.ack).toHaveBeenCalledWith(originalMsgMock);
    });

    it('should use fallback traveller email when neither email nor travellerEmail is provided', async () => {
        const envelope = createEnvelope({
            payload: {
                bookingId: validBookingId,
                travellerId: 'trv-77',
                amountPiasters: 12000,
            },
        });

        await consumer.handleBookingConfirmed(envelope, rmqContextMock);

        expect(mailServiceMock.sendBookingConfirmation).toHaveBeenCalledWith(
            expect.objectContaining({
                to: 'traveller-trv-77@enr.local',
                amountEgp: '120.00',
            }),
        );
        expect(channelMock.ack).toHaveBeenCalledWith(originalMsgMock);
    });

    it('should skip duplicate eventId already present in processed_events and ack immediately', async () => {
        dataSourceMock.query.mockResolvedValueOnce([{ event_id: validEventId }]);

        await consumer.handleBookingConfirmed(createEnvelope(), rmqContextMock);

        expect(mailServiceMock.sendBookingConfirmation).not.toHaveBeenCalled();
        expect(dataSourceMock.query).toHaveBeenCalledTimes(1);
        expect(channelMock.ack).toHaveBeenCalledWith(originalMsgMock);
        expect(channelMock.nack).not.toHaveBeenCalled();
    });

    it('should skip DB idempotency query and insert when eventId is not a valid UUID', async () => {
        const envelope = createEnvelope({ eventId: 'non-uuid-event-id' });

        await consumer.handleBookingConfirmed(envelope, rmqContextMock);

        expect(dataSourceMock.query).not.toHaveBeenCalled();
        expect(mailServiceMock.sendBookingConfirmation).toHaveBeenCalledTimes(1);
        expect(channelMock.ack).toHaveBeenCalledWith(originalMsgMock);
    });

    it('should retry on rate limit errors (550 or Too many emails) and succeed on subsequent attempt', async () => {
        jest.useFakeTimers();
        const setTimeoutSpy = jest.spyOn(global, 'setTimeout');

        mailServiceMock.sendBookingConfirmation
            .mockRejectedValueOnce(new Error('550 Too many emails per second'))
            .mockRejectedValueOnce(new Error('Mailtrap rate limit: too many emails'))
            .mockResolvedValueOnce(undefined);

        const promise = consumer.handleBookingConfirmed(createEnvelope(), rmqContextMock);

        await Promise.resolve();
        await Promise.resolve();
        expect(setTimeoutSpy).toHaveBeenLastCalledWith(expect.any(Function), 1500);
        await jest.advanceTimersByTimeAsync(1500);

        await Promise.resolve();
        await Promise.resolve();
        expect(setTimeoutSpy).toHaveBeenLastCalledWith(expect.any(Function), 3000);
        await jest.advanceTimersByTimeAsync(3000);

        await promise;

        expect(mailServiceMock.sendBookingConfirmation).toHaveBeenCalledTimes(3);
        expect(channelMock.ack).toHaveBeenCalledWith(originalMsgMock);
        expect(channelMock.nack).not.toHaveBeenCalled();
    });

    it('should send message to DLQ (nack with requeue=false) when mail sending fails permanently or exceeds retries', async () => {
        jest.useFakeTimers();
        mailServiceMock.sendBookingConfirmation.mockRejectedValue(
            new Error('550 Too many emails'),
        );

        const promise = consumer.handleBookingConfirmed(createEnvelope(), rmqContextMock);

        for (let attempt = 1; attempt < 3; attempt++) {
            await Promise.resolve();
            await Promise.resolve();
            await jest.advanceTimersByTimeAsync(attempt * 1500);
        }

        await promise;

        expect(mailServiceMock.sendBookingConfirmation).toHaveBeenCalledTimes(3);
        expect(channelMock.nack).toHaveBeenCalledWith(originalMsgMock, false, false);
        expect(channelMock.ack).not.toHaveBeenCalled();
    });

    it('should send message to DLQ when payload is invalid JSON or DB query fails', async () => {
        await consumer.handleBookingConfirmed('{invalid-json' as any, rmqContextMock);

        expect(channelMock.nack).toHaveBeenCalledWith(originalMsgMock, false, false);
        expect(channelMock.ack).not.toHaveBeenCalled();
    });
});