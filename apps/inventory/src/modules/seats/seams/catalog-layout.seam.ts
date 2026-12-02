import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ClientGrpc } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { Metadata } from '@grpc/grpc-js';
import { CacheService } from 'libs/cache/src';

export interface LayoutSeatSpec {
    coachNumber: number;
    seatNumber: string;
    classCode: string;
    seatLayout: '2+1' | '2+2' | string;
    rowNumber: number;
    seatColumn: string;
    adjacentSeatNumber: string | null;
}

export interface CoachLayoutSnapshot {
    layoutId: string;
    layoutVersion: number;
    seats: LayoutSeatSpec[];
}

interface CatalogLayoutGrpcService {
    getCoachLayout(
        data: { layoutId: string; layoutVersion: number },
        metadata?: Metadata,
    ): any;
}

export class UpstreamNotReadyException extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'UpstreamNotReadyException';
    }
}

@Injectable()
export class CatalogLayoutSeam implements OnModuleInit {
    private readonly logger = new Logger(CatalogLayoutSeam.name);
    private readonly DEADLINE_MS = 2000;
    private readonly LAYOUT_CACHE_TTL_SECONDS = 86400; // 24h (immutable versioned layout)
    private catalogGrpc!: CatalogLayoutGrpcService;

    constructor(
        @Inject('CATALOG_PACKAGE')
        private readonly client: ClientGrpc,
        private readonly cacheService: CacheService,
    ) { }

    onModuleInit() {
        this.catalogGrpc = this.client.getService<CatalogLayoutGrpcService>('CatalogService');
    }

    async getLayout(
        layoutId: string,
        layoutVersion: number,
        correlationId?: string,
    ): Promise<CoachLayoutSnapshot> {
        const cacheKey = `inv:layout:${layoutId}:v${layoutVersion}`;

        // 1. Try shared Redis cache first (graceful fallback if Redis is down)
        try {
            const cachedRaw = await this.cacheService.get(cacheKey);
            if (cachedRaw) {
                return JSON.parse(cachedRaw) as CoachLayoutSnapshot;
            }
        } catch {
            this.logger.warn(`Redis unavailable reading ${cacheKey}; falling back to Catalog gRPC`);
        }

        // 2. Fetch from Catalog via gRPC with strict 2s deadline
        const metadata = new Metadata();
        if (correlationId) {
            metadata.set('x-correlation-id', correlationId);
        }

        try {
            const response: CoachLayoutSnapshot = await firstValueFrom(
                this.catalogGrpc
                    .getCoachLayout({ layoutId, layoutVersion }, metadata)
                    .pipe(timeout(this.DEADLINE_MS)),
            );

            if (!response || !Array.isArray(response.seats)) {
                throw new UpstreamNotReadyException(
                    `Catalog returned empty layout for ${cacheKey}`,
                );
            }

            // 3. Populate Redis cache (best-effort)
            try {
                await this.cacheService.set(
                    cacheKey,
                    JSON.stringify(response),
                    this.LAYOUT_CACHE_TTL_SECONDS,
                );
            } catch {
                // Non-fatal if Redis write fails
            }

            return response;
        } catch (error: any) {
            this.logger.warn(
                `Failed fetching layout ${cacheKey} from catalog within ${this.DEADLINE_MS}ms: ${error?.message}`,
            );
            throw new UpstreamNotReadyException(
                `Catalog layout ${cacheKey} unavailable: ${error?.message}`,
            );
        }
    }
}