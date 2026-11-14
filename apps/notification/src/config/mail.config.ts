import { registerAs } from '@nestjs/config';

export interface MailConfig {
    host: string;
    port: number;
    user: string;
    pass: string;
    from: string;
}

export default registerAs(
    'mail',
    (): MailConfig => ({
        host: process.env.MAIL_HOST || 'sandbox.smtp.mailtrap.io',
        port: parseInt(process.env.MAIL_PORT || '2525', 10),
        user: process.env.MAIL_USER || '',
        pass: process.env.MAIL_PASS || '',
        from: process.env.MAIL_FROM || '"ENR Support" <no-reply@enr.com>',
    }),
);