import { Module } from '@nestjs/common';
import { MailerModule } from '@nestjs-modules/mailer';
import { HandlebarsAdapter } from '@nestjs-modules/mailer/dist/adapters/handlebars.adapter';
import { ConfigService } from '@nestjs/config';
import { join } from 'path';
import { MailService } from './mail.service';
import { MailConfig } from '../../config/mail.config';

@Module({
    imports: [
        MailerModule.forRootAsync({
            inject: [ConfigService],
            useFactory: (config: ConfigService) => {
                const mail = config.get<MailConfig>('mail')!;
                return {
                    transport: {
                        host: mail.host,
                        port: mail.port,
                        auth: {
                            user: mail.user,
                            pass: mail.pass,
                        },
                    },
                    defaults: {
                        from: mail.from,
                    },
                    template: {
                        dir: join(__dirname, 'modules/mail/templates'),
                        adapter: new HandlebarsAdapter(),
                        options: {
                            strict: true,
                        },
                    },
                };
            },
        }),
    ],
    providers: [MailService],
    exports: [MailService],
})
export class MailModule { }