import { Injectable, Logger } from '@nestjs/common';
import { MailerService } from '@nestjs-modules/mailer';

@Injectable()
export class MailService {
    private readonly logger = new Logger(MailService.name);

    constructor(private readonly mailerService: MailerService) { }

    async sendVerificationCode(to: string, firstName: string, code: string): Promise<void> {
        try {
            await this.mailerService.sendMail({
                to,
                subject: 'Your verification code',
                template: './verification',
                context: { firstName, code },
            });
            this.logger.log(`Verification email sent successfully to ${to}`);
        } catch (error) {
            this.logger.error(`Failed to send email to ${to}: ${error.message}`, error.stack);
            throw error;
        }
    }

    async sendResetPasswordCode(to: string, firstName: string, code: string): Promise<void> {
        try {
            await this.mailerService.sendMail({
                to,
                subject: 'Reset your password',
                template: './reset-password',
                context: { firstName, code },
            });
            this.logger.log(`Reset password email sent successfully to ${to}`);
        } catch (error) {
            this.logger.error(`Failed to send reset email to ${to}: ${error.message}`, error.stack);
            throw error;
        }
    }
}