import {
    Injectable,
    Logger,
    OnModuleDestroy,
    OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import * as amqp from 'amqplib';
import { AvailabilityCoalescerService } from '../services/availability-coalescer.service';

@Injectable()
export class InventoryAvailabilityProcessor
    implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(InventoryAvailabilityProcessor.name);
    private connection: amqp.ChannelModel | null = null;
    private channel: amqp.Channel | null = null;

    constructor(
        private readonly configService: ConfigService,
        private readonly dataSource: DataSource,
        private readonly coalescer: AvailabilityCoalescerService,
    ) { }

    async onModuleInit(): Promise<void> {
        try {
            const rabbitUrl =
                this.configService.get<string>('RABBITMQ_URL') ||
                'amqp://guest:guest@rabbitmq:5672';
            this.connection = await amqp.connect(rabbitUrl);
            this.channel = await this.connection.createChannel();

            const exchange = 'enr.events';
            const queue = 'catalog.inventory-availability.q';

            await this.channel.assertExchange(exchange, 'topic', { durable: true });
            await this.channel.assertQueue(queue, { durable: true });

            const routingKeys = [
                'inventory.hold.created',
                'inventory.hold.released',
                'inventory.trip.on_sale',
            ];
            for (const rk of routingKeys) {
                await this.channel.bindQueue(queue, exchange, rk);
            }

            await this.channel.prefetch(100);
            await this.channel.consume(queue, async (msg) => {
                if (!msg) return;
                try {
                    await this.handleMessage(msg);
                    this.channel?.ack(msg);
                } catch (err) {
                    this.logger.error(
                        `Failed processing inventory availability event: ${(err as Error).message}`,
                    );
                    this.channel?.nack(msg, false, false);
                }
            });

            this.logger.log(
                `Listening on [${queue}] for inventory seat availability events.`,
            );
        } catch (err) {
            this.logger.warn(
                `RabbitMQ availability consumer degraded: ${(err as Error).message}`,
            );
        }
    }

    private async handleMessage(msg: amqp.ConsumeMessage): Promise<void> {
        const raw = JSON.parse(msg.content.toString());
        const payload = raw.payload || raw;
        const eventId: string =
            raw.eventId || raw.id || msg.properties.messageId;
        const routingKey = msg.fields.routingKey;

        if (!eventId) return;

        // 1. Idempotency check via Inbox table
        const inserted = await this.dataSource.query(
            `INSERT INTO catalog_inbox_events (event_id, event_type, processed_at)
             VALUES ($1, $2, NOW())
             ON CONFLICT (event_id) DO NOTHING
             RETURNING event_id`,
            [eventId, routingKey],
        );
        if (!inserted || inserted.length === 0) return;

        // 2. Extract tripId -> seq pairs
        // Case A: Hold events carry tripVersions: { [tripId]: seq }
        if (payload.tripVersions && typeof payload.tripVersions === 'object') {
            for (const [tripId, seqVal] of Object.entries(payload.tripVersions)) {
                this.coalescer.enqueue(tripId, Number(seqVal));
            }
            return;
        }

        // Case B: Trip publication event carries { tripId, availabilitySeq }
        if (payload.tripId && payload.availabilitySeq !== undefined) {
            this.coalescer.enqueue(
                String(payload.tripId),
                Number(payload.availabilitySeq),
            );
        }
    }

    async onModuleDestroy(): Promise<void> {
        await this.channel?.close().catch(() => { });
        await this.connection?.close().catch(() => { });
    }
}