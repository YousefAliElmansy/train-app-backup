import {
    BadRequestException,
    Controller,
    Headers,
    HttpCode,
    Logger,
    Post,
    Req,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';

@Controller('webhooks')
export class WebhooksController {
    private readonly logger = new Logger(WebhooksController.name);
    private readonly paymentHttpUrl: string;

    constructor(private readonly configService: ConfigService) {
        const host =
            this.configService.get<string>('payment.httpHost') ??
            process.env.PAYMENT_HTTP_HOST ??
            'localhost';
        const port =
            this.configService.get<number>('payment.httpPort') ??
            Number(process.env.PAYMENT_HTTP_PORT ?? 50056);
        this.paymentHttpUrl = `http://${host}:${port}`;
    }

    @Post('stripe')
    @HttpCode(200)
    async forwardStripeWebhook(
        @Req() req: Request & { rawBody?: Buffer },
        @Headers('stripe-signature') signature: string | undefined,
    ) {
        if (!req.rawBody || !Buffer.isBuffer(req.rawBody) || req.rawBody.length === 0) {
            throw new BadRequestException('Missing raw body for Stripe webhook');
        }

        const targetUrl = `${this.paymentHttpUrl}/webhooks/stripe`;
        const response = await fetch(targetUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...(signature ? { 'stripe-signature': signature } : {}),
            },
            body: new Uint8Array(req.rawBody),
        });

        const text = await response.text();
        let parsed: unknown;
        try {
            parsed = JSON.parse(text);
        } catch {
            parsed = { raw: text };
        }

        if (!response.ok) {
            this.logger.warn(`Payment webhook forward failed with status ${response.status}`);
            throw new BadRequestException(parsed);
        }

        return parsed;
    }
}