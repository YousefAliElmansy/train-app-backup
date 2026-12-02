import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import * as amqp from 'amqplib';
import { TripsCacheService } from '../trips-cache.service';
import { StationsCacheService } from '../../stations/stations.cache.service';

@Injectable()
export class CacheInvalidationProcessor implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(CacheInvalidationProcessor.name);
    private connection: amqp.ChannelModel | null = null;
    private channel: amqp.Channel | null = null;

    constructor(
        private readonly configService: ConfigService,
        private readonly dataSource: DataSource,
        private readonly tripsCache: TripsCacheService,
        private readonly stationsCache: StationsCacheService,
    ) { }

    async onModuleInit() {
        try {
            const rabbitUrl =
                this.configService.get<string>('RABBITMQ_URL') ||
                'amqp://guest:guest@rabbitmq:5672';
            this.connection = await amqp.connect(rabbitUrl);
            this.channel = await this.connection.createChannel();

            const exchange = 'enr.events';
            const queue = 'catalog.cache-invalidation.q';

            await this.channel.assertExchange(exchange, 'topic', { durable: true });
            await this.channel.assertQueue(queue, { durable: true });

            const routingKeys = [
                'catalog.schedule.published',
                'catalog.fare.updated',
                'catalog.trip.cancelled',
                'catalog.station.updated',
            ];
            for (const rk of routingKeys) {
                await this.channel.bindQueue(queue, exchange, rk);
            }

            await this.channel.prefetch(20);
            await this.channel.consume(queue, async (msg) => {
                if (!msg) return;
                try {
                    await this.handleMessage(msg);
                    this.channel?.ack(msg);
                } catch (err) {
                    this.logger.error(`Failed processing invalidation event: ${(err as Error).message}`);
                    this.channel?.nack(msg, false, false);
                }
            });

            this.logger.log(`Listening on [${queue}] for event-driven cache invalidation.`);
        } catch (err) {
            this.logger.warn(`RabbitMQ invalidation consumer degraded: ${(err as Error).message}`);
        }
    }

    private async handleMessage(msg: amqp.ConsumeMessage) {
        const raw = JSON.parse(msg.content.toString());
        const payload = raw.payload || raw;
        const eventId: string = raw.eventId || raw.id || msg.properties.messageId;
        const routingKey = msg.fields.routingKey;

        if (!eventId) return;

        const inserted = await this.dataSource.query(
            `INSERT INTO catalog_inbox_events (event_id, event_type, processed_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (event_id) DO NOTHING
       RETURNING event_id`,
            [eventId, routingKey],
        );
        if (!inserted || inserted.length === 0) return;

        const tags: string[] = [];
        const epochs: string[] = [];

        if (routingKey === 'catalog.station.updated' || payload.stationId) {
            await this.stationsCache.invalidate();
            if (payload.stationId) {
                tags.push(`tag:station:${payload.stationId}`);
            }
        }

        if (payload.tripId) {
            tags.push(`tag:trip:${payload.tripId}`);
            epochs.push(this.tripsCache.buildTripEpochKey(payload.tripId));
        }
        if (payload.serviceDate) {
            tags.push(`tag:date:${payload.serviceDate}`);
        }
        if (payload.originStationId && payload.destinationStationId) {
            tags.push(`tag:route:${payload.originStationId}:${payload.destinationStationId}`);
            if (payload.serviceDate) {
                epochs.push(
                    this.tripsCache.buildSearchEpochKey(
                        payload.originStationId,
                        payload.destinationStationId,
                        payload.serviceDate,
                    ),
                );
            }
        }

        if (tags.length > 0 || epochs.length > 0) {
            await this.tripsCache.invalidateTagsAndBumpEpochs(tags, epochs);
        }

        this.logger.log(`Invalidated cache for event [${routingKey}] (${eventId})`);
    }

    async onModuleDestroy() {
        await this.channel?.close().catch(() => { });
        await this.connection?.close().catch(() => { });
    }
}