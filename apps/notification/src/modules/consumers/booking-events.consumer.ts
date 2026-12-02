import { Controller, Logger } from '@nestjs/common';
import { Ctx, EventPattern, Payload, RmqContext } from '@nestjs/microservices';
import { DataSource } from 'typeorm';
import { MailService, TicketMailItem } from '../mail/mail.service';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const MAX_SEND_RETRIES = 3;

interface BookingConfirmedEventEnvelope {
  eventId?: string;
  eventType?: string;
  payload?: Record<string, any>;
  [key: string]: any;
}

@Controller()
export class BookingEventsConsumer {
  private readonly logger = new Logger(BookingEventsConsumer.name);
  private readonly handlerName = BookingEventsConsumer.name;

  constructor(
    private readonly dataSource: DataSource,
    private readonly mailService: MailService,
  ) { }

  @EventPattern('booking.confirmed')
  async handleBookingConfirmed(
    @Payload() raw: BookingConfirmedEventEnvelope,
    @Ctx() context: RmqContext,
  ): Promise<void> {
    const channel = context.getChannelRef();
    const originalMsg = context.getMessage();

    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : (raw ?? {});
      const eventId: string | undefined =
        parsed?.eventId ?? originalMsg?.properties?.messageId;
      const payload: Record<string, any> = parsed?.payload ?? parsed ?? {};

      if (eventId && (await this.isAlreadyProcessed(eventId))) {
        this.logger.log(`Duplicate booking.confirmed event [${eventId}] skipped`);
        channel.ack(originalMsg);
        return;
      }

      const bookingRef = payload.bookingReference ?? payload.bookingId;
      const amountEgp =
        typeof payload.amountPiasters === 'number'
          ? (payload.amountPiasters / 100).toFixed(2)
          : '0.00';

      const tickets: TicketMailItem[] = Array.isArray(payload.tickets)
        ? payload.tickets
        : [];

      await this.sendEmailWithRetry(
        {
          to:
            payload.email ??
            payload.travellerEmail ??
            `traveller-${payload.travellerId}@enr.local`,
          bookingReference: bookingRef,
          bookingId: payload.bookingId,
          amountEgp,
          currency: payload.currency ?? 'EGP',
          tickets,
        },
        bookingRef,
      );

      if (eventId) {
        await this.markProcessed(eventId);
      }

      this.logger.log(
        `Confirmation & ticket email dispatched for booking [${bookingRef}] (${tickets.length} ticket(s))`,
      );
      channel.ack(originalMsg);
    } catch (err) {
      this.logger.error(
        `Failed handling booking.confirmed in notification; sending to DLQ: ${(err as Error).message}`,
        (err as Error).stack,
      );
      channel.nack(originalMsg, false, false);
    }
  }

  private async sendEmailWithRetry(
    mailData: {
      to: string;
      bookingReference: string;
      bookingId: string;
      amountEgp: string;
      currency: string;
      tickets: TicketMailItem[];
    },
    bookingRef: string,
  ): Promise<void> {
    for (let attempt = 1; attempt <= MAX_SEND_RETRIES; attempt++) {
      try {
        await this.mailService.sendBookingConfirmation(mailData);
        return;
      } catch (err) {
        const msgText = (err as Error).message ?? '';
        const isRateLimit =
          msgText.includes('550') ||
          msgText.toLowerCase().includes('too many emails');

        if (!isRateLimit || attempt === MAX_SEND_RETRIES) {
          throw err;
        }

        const delayMs = attempt * 1500;
        this.logger.warn(
          `Mailtrap rate limit hit for booking [${bookingRef}] (attempt ${attempt}/${MAX_SEND_RETRIES}); retrying in ${delayMs}ms`,
        );
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }

  private async isAlreadyProcessed(eventId: string): Promise<boolean> {
    if (!UUID_REGEX.test(eventId)) {
      return false;
    }

    const rows = await this.dataSource.query(
      `SELECT event_id FROM processed_events WHERE event_id = $1::uuid AND handler_name = $2 LIMIT 1`,
      [eventId, this.handlerName],
    );

    return Array.isArray(rows) && rows.length > 0;
  }

  private async markProcessed(eventId: string): Promise<void> {
    if (!UUID_REGEX.test(eventId)) {
      this.logger.warn(
        `Event ID [${eventId}] is not a valid UUID; skipping processed_events insert`,
      );
      return;
    }

    await this.dataSource.query(
      `INSERT INTO processed_events (event_id, handler_name)
       VALUES ($1::uuid, $2)
       ON CONFLICT (event_id, handler_name) DO NOTHING`,
      [eventId, this.handlerName],
    );
  }
}