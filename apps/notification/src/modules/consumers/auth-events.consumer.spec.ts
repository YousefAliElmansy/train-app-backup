import { Logger } from '@nestjs/common';
import { RmqContext } from '@nestjs/microservices';
import { EntityManager } from 'typeorm';
import { MailService } from '../mail/mail.service';
import { InboxService } from 'libs/inbox/src';
import { AuthEventsConsumer } from './auth-events.consumer';

describe('AuthEventsConsumer', () => {
    let consumer: AuthEventsConsumer;
    let mailServiceMock: {
        sendVerificationCode: jest.Mock;
        sendResetPasswordCode: jest.Mock;
    };
    let inboxServiceMock: {
        executeOnce: jest.Mock;
    };
    let entityManagerMock: jest.Mocked<Partial<EntityManager>>;
    let channelMock: {
        ack: jest.Mock;
        nack: jest.Mock;
    };
    let originalMsgMock: Record<string, unknown>;
    let rmqContextMock: RmqContext;

    const createMessage = (overrides: Partial<{
        event_id: string;
        eventType: string;
        userId: string;
        email: string;
        firstName: string;
        lastName?: string;
        code: string;
    }> = {}) => ({
        event_id: 'evt-101',
        eventType: 'user.registered',
        userId: 'usr-1',
        email: 'yousef@example.com',
        firstName: 'Yousef',
        lastName: 'Elmansy',
        code: '482910',
        ...overrides,
    });

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

        mailServiceMock = {
            sendVerificationCode: jest.fn().mockResolvedValue(undefined),
            sendResetPasswordCode: jest.fn().mockResolvedValue(undefined),
        };

        inboxServiceMock = {
            executeOnce: jest.fn().mockImplementation(
                async (_em, _eventId, _handlerName, fn: () => Promise<void>) => {
                    await fn();
                    return true;
                },
            ),
        };

        entityManagerMock = {};

        channelMock = {
            ack: jest.fn(),
            nack: jest.fn(),
        };

        originalMsgMock = { fields: { routingKey: 'user.registered' } };

        rmqContextMock = {
            getChannelRef: jest.fn().mockReturnValue(channelMock),
            getMessage: jest.fn().mockReturnValue(originalMsgMock),
        } as unknown as RmqContext;

        consumer = new AuthEventsConsumer(
            mailServiceMock as unknown as MailService,
            inboxServiceMock as unknown as InboxService,
            entityManagerMock as EntityManager,
        );
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    describe('handleUserRegistered', () => {
        it('should send verification email via inboxService.executeOnce and ack message', async () => {
            const msg = createMessage();

            await consumer.handleUserRegistered(msg, rmqContextMock);

            expect(inboxServiceMock.executeOnce).toHaveBeenCalledWith(
                entityManagerMock,
                'evt-101',
                'SendVerificationEmailConsumer',
                expect.any(Function),
            );
            expect(mailServiceMock.sendVerificationCode).toHaveBeenCalledWith(
                'yousef@example.com',
                'Yousef',
                '482910',
            );
            expect(channelMock.ack).toHaveBeenCalledWith(originalMsgMock);
            expect(channelMock.nack).not.toHaveBeenCalled();
        });

        it('should ack message without re-sending when inboxService reports already processed', async () => {
            inboxServiceMock.executeOnce.mockResolvedValueOnce(false);
            const msg = createMessage();

            await consumer.handleUserRegistered(msg, rmqContextMock);

            expect(mailServiceMock.sendVerificationCode).not.toHaveBeenCalled();
            expect(channelMock.ack).toHaveBeenCalledWith(originalMsgMock);
            expect(channelMock.nack).not.toHaveBeenCalled();
        });

        it('should nack without requeue (DLQ) when required fields are missing', async () => {
            const invalidMsg = createMessage({ code: '' });

            await consumer.handleUserRegistered(invalidMsg, rmqContextMock);

            expect(inboxServiceMock.executeOnce).not.toHaveBeenCalled();
            expect(mailServiceMock.sendVerificationCode).not.toHaveBeenCalled();
            expect(channelMock.nack).toHaveBeenCalledWith(originalMsgMock, false, false);
            expect(channelMock.ack).not.toHaveBeenCalled();
        });
    });

    describe('handlePasswordResetRequested', () => {
        it('should send password reset code via inboxService.executeOnce and ack message', async () => {
            const msg = createMessage({
                event_id: 'evt-reset-1',
                eventType: 'password.reset.requested',
                code: '991234',
            });

            await consumer.handlePasswordResetRequested(msg, rmqContextMock);

            expect(inboxServiceMock.executeOnce).toHaveBeenCalledWith(
                entityManagerMock,
                'evt-reset-1',
                'SendPasswordResetEmailConsumer',
                expect.any(Function),
            );
            expect(mailServiceMock.sendResetPasswordCode).toHaveBeenCalledWith(
                'yousef@example.com',
                'Yousef',
                '991234',
            );
            expect(channelMock.ack).toHaveBeenCalledWith(originalMsgMock);
            expect(channelMock.nack).not.toHaveBeenCalled();
        });
    });

    describe('retry and DLQ handling', () => {
        it('should backoff, increment failure count, and nack with requeue=true before reaching MAX_RETRIES', async () => {
            jest.useFakeTimers();
            const setTimeoutSpy = jest.spyOn(global, 'setTimeout');
            inboxServiceMock.executeOnce.mockRejectedValue(new Error('SMTP timeout'));
            const msg = createMessage({ event_id: 'evt-retry-1' });

            const firstAttemptPromise = consumer.handleUserRegistered(msg, rmqContextMock);
            await Promise.resolve();
            expect(setTimeoutSpy).toHaveBeenLastCalledWith(expect.any(Function), 2000);
            await jest.advanceTimersByTimeAsync(2000);
            await firstAttemptPromise;

            expect(channelMock.nack).toHaveBeenNthCalledWith(1, originalMsgMock, false, true);

            const secondAttemptPromise = consumer.handleUserRegistered(msg, rmqContextMock);
            await Promise.resolve();
            expect(setTimeoutSpy).toHaveBeenLastCalledWith(expect.any(Function), 4000);
            await jest.advanceTimersByTimeAsync(4000);
            await secondAttemptPromise;

            expect(channelMock.nack).toHaveBeenNthCalledWith(2, originalMsgMock, false, true);
            expect(channelMock.ack).not.toHaveBeenCalled();
        });

        it('should send message to DLQ (requeue=false) and clear failure counter after 3 failed attempts', async () => {
            jest.useFakeTimers();
            inboxServiceMock.executeOnce.mockRejectedValue(new Error('SMTP permanent failure'));
            const msg = createMessage({ event_id: 'evt-dlq-1' });

            for (let i = 0; i < 2; i++) {
                const promise = consumer.handleUserRegistered(msg, rmqContextMock);
                await jest.advanceTimersByTimeAsync(2000 * (i + 1));
                await promise;
            }

            // 3rd attempt hits MAX_RETRIES (3) -> DLQ immediately without extra backoff wait
            await consumer.handleUserRegistered(msg, rmqContextMock);

            expect(channelMock.nack).toHaveBeenNthCalledWith(3, originalMsgMock, false, false);

            // Subsequent event with same event_id starts fresh from attempt 1 (requeue=true)
            const nextPromise = consumer.handleUserRegistered(msg, rmqContextMock);
            await jest.advanceTimersByTimeAsync(2000);
            await nextPromise;

            expect(channelMock.nack).toHaveBeenNthCalledWith(4, originalMsgMock, false, true);
        });
    });
});