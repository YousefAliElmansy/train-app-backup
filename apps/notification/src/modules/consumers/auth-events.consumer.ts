import { Controller, Logger } from '@nestjs/common';
import { EventPattern, Payload, Ctx, RmqContext } from '@nestjs/microservices';
import { EntityManager } from 'typeorm';
import { MailService } from '../mail/mail.service';
import { InboxService } from 'libs/inbox/src';

interface CodeEmailMessage {
    event_id: string;
    eventType: string;
    userId: string;
    email: string;
    firstName: string;
    lastName?: string;
    code: string;
}

const MAX_RETRIES = 3;

@Controller()
export class AuthEventsConsumer {
    private readonly logger = new Logger(AuthEventsConsumer.name);
    private readonly VERIFY_HANDLER_NAME = 'SendVerificationEmailConsumer';
    private readonly RESET_HANDLER_NAME = 'SendPasswordResetEmailConsumer';

    private readonly failures = new Map<string, number>();

    constructor(
        private readonly mailService: MailService,
        private readonly inboxService: InboxService,
        private readonly entityManager: EntityManager,
    ) { }

    @EventPattern('user.registered')
    async handleUserRegistered(
        @Payload() message: CodeEmailMessage,
        @Ctx() context: RmqContext,
    ): Promise<void> {
        await this.processCodeEmail(message, context, this.VERIFY_HANDLER_NAME, (email, name, code) =>
            this.mailService.sendVerificationCode(email, name, code),
        );
    }

    @EventPattern('password.reset.requested')
    async handlePasswordResetRequested(
        @Payload() message: CodeEmailMessage,
        @Ctx() context: RmqContext,
    ): Promise<void> {
        await this.processCodeEmail(message, context, this.RESET_HANDLER_NAME, (email, name, code) =>
            this.mailService.sendResetPasswordCode(email, name, code),
        );
    }

    private async processCodeEmail(
        message: CodeEmailMessage,
        context: RmqContext,
        handlerName: string,
        send: (email: string, firstName: string, code: string) => Promise<void>,
    ): Promise<void> {
        const channel = context.getChannelRef();
        const originalMsg = context.getMessage();
        const { event_id, email, firstName, code } = message;

        if (!event_id || !email || !code) {
            this.logger.error(
                `[${handlerName}] Invalid message, sending to DLQ. Missing required fields (event_id/email/code).`,
            );
            channel.nack(originalMsg, false, false);
            return;
        }

        const key = `${handlerName}:${event_id}`;

        try {
            const executed = await this.inboxService.executeOnce(
                this.entityManager,
                event_id,
                handlerName,
                async () => {
                    await send(email, firstName, code);
                },
            );

            this.logger.log(
                executed
                    ? `[${handlerName}] Event ${event_id} processed and email sent.`
                    : `[${handlerName}] Event ${event_id} was already processed previously.`,
            );

            this.failures.delete(key);
            channel.ack(originalMsg);
        } catch (error) {
            const attempts = (this.failures.get(key) ?? 0) + 1;

            if (attempts >= MAX_RETRIES) {
                this.failures.delete(key);
                this.logger.error(
                    `[${handlerName}] Event ${event_id} failed ${attempts} times, sending to DLQ: ${error.message}`,
                    error.stack,
                );
                channel.nack(originalMsg, false, false);
                return;
            }

            this.failures.set(key, attempts);
            this.logger.warn(
                `[${handlerName}] Event ${event_id} failed (attempt ${attempts}/${MAX_RETRIES}): ${error.message}`,
            );

            await new Promise((resolve) => setTimeout(resolve, 2000 * attempts));
            channel.nack(originalMsg, false, true);
        }
    }
}