import { Injectable, Logger } from '@nestjs/common';
import {
    OccupiedSeatRemovalRefusedError,
    SyncTripPublicationUseCase,
    TripPublishedPayload,
} from '../use-cases/sync-trip-publication.use-case';
import { UpstreamNotReadyException } from '../seams/catalog-layout.seam';

export interface RmqRawMessage {
    fields: {
        exchange: string;
        routingKey: string;
    };
    content: Buffer;
    properties: {
        messageId?: string;
        headers?: Record<string, any>;
    };
}

@Injectable()
export class TripPublishedProcessor {
    private readonly logger = new Logger(TripPublishedProcessor.name);
    private readonly MAX_RETRIES = 5;

    constructor(private readonly syncUseCase: SyncTripPublicationUseCase) { }

    private toInt(value: unknown, fallback: number): number {
        if (typeof value === 'number' && Number.isFinite(value)) {
            return Math.trunc(value);
        }
        if (typeof value === 'string') {
            const match = value.match(/\d+/);
            if (match) {
                const parsed = Number(match[0]);
                if (Number.isFinite(parsed)) {
                    return parsed;
                }
            }
        }
        return fallback;
    }

    private normalizeTimestamp(rawTime: unknown, serviceDate?: string): string | null {
        if (!rawTime || typeof rawTime !== 'string') {
            return null;
        }
        const trimmed = rawTime.trim();
        if (!trimmed) {
            return null;
        }
        if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
            return trimmed;
        }
        if (/^\d{2}:\d{2}(:\d{2})?$/.test(trimmed)) {
            const baseDate =
                serviceDate && /^\d{4}-\d{2}-\d{2}/.test(serviceDate)
                    ? serviceDate.slice(0, 10)
                    : new Date().toISOString().slice(0, 10);
            const normalizedTime = trimmed.length === 5 ? `${trimmed}:00` : trimmed;
            return `${baseDate}T${normalizedTime}+02:00`;
        }
        return trimmed;
    }

    async handleMessage(channel: any, msg: RmqRawMessage): Promise<void> {
        const headers = msg.properties?.headers ?? {};
        const retryCount = Number(headers['x-retry-count'] ?? 0);
        const correlationId = headers['x-correlation-id']?.toString();

        try {
            const rawBody = JSON.parse(msg.content.toString('utf8'));
            const unwrapped =
                rawBody?.data?.payload ??
                rawBody?.data ??
                rawBody?.payload ??
                rawBody;

            const serviceDate: string | undefined =
                unwrapped.serviceDate ?? unwrapped.service_date;

            const payload: TripPublishedPayload = {
                eventId:
                    unwrapped.eventId ??
                    unwrapped.event_id ??
                    msg.properties?.messageId,
                messageId:
                    unwrapped.messageId ??
                    unwrapped.eventId ??
                    unwrapped.event_id ??
                    msg.properties?.messageId,
                tripId: unwrapped.tripId ?? unwrapped.trip_id,
                publicationVersion: this.toInt(
                    unwrapped.publicationVersion ?? unwrapped.publication_version,
                    1,
                ),
                layoutId:
                    unwrapped.layoutId ??
                    unwrapped.layout_id ??
                    unwrapped.trainId ??
                    unwrapped.train_id,
                layoutVersion: this.toInt(
                    unwrapped.layoutVersion ?? unwrapped.layout_version,
                    1,
                ),
                stops: (unwrapped.stops ?? []).map((s: any, index: number) => ({
                    idx: this.toInt(
                        s.idx ?? s.stopOrder ?? s.stop_order ?? s.sequence ?? s.seq,
                        index,
                    ),
                    stationId: s.stationId ?? s.station_id,
                    departsAt: this.normalizeTimestamp(
                        s.departsAt ??
                        s.departs_at ??
                        s.departureTime ??
                        s.departure_time ??
                        null,
                        serviceDate,
                    ),
                })),
                correlationId,
            };

            await this.syncUseCase.execute(payload);
            channel.ack(msg);
        } catch (error: any) {
            if (error instanceof OccupiedSeatRemovalRefusedError) {
                this.logger.error(
                    `Sending refused publication to DLQ immediately: ${error.message}`,
                );
                channel.nack(msg, false, false);
                return;
            }

            if (retryCount < this.MAX_RETRIES) {
                const nextRetry = retryCount + 1;
                const backoffMs = Math.min(1000 * Math.pow(2, retryCount), 30000);
                const jitterMs = Math.floor(Math.random() * 500);

                this.logger.warn(
                    `Retry ${nextRetry}/${this.MAX_RETRIES} for trip publication after ${backoffMs + jitterMs}ms (${error instanceof UpstreamNotReadyException ? 'UpstreamNotReady' : error?.message})`,
                );

                await new Promise((resolve) =>
                    setTimeout(resolve, backoffMs + jitterMs),
                );

                channel.publish(
                    msg.fields.exchange || 'enr.events',
                    msg.fields.routingKey || 'catalog.trip.published',
                    msg.content,
                    {
                        ...msg.properties,
                        headers: {
                            ...headers,
                            'x-retry-count': nextRetry,
                        },
                    },
                );
                channel.ack(msg);
            } else {
                this.logger.error(
                    `Max retries (${this.MAX_RETRIES}) exhausted for trip publication. Dead-lettering message.`,
                );
                channel.nack(msg, false, false);
            }
        }
    }
}