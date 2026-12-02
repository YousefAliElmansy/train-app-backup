import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ClientGrpc } from '@nestjs/microservices';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { firstValueFrom, timeout } from 'rxjs';
import { TripsCacheService } from '../trips-cache.service';
import { CoachClass } from '../entities/coach-class.entity';

export interface SeatAvailabilityQuery {
    tripId: string;
    coachClassId: string;
    originStationId: string;
    destinationStationId: string;
    totalClassSeats: number;
}

export interface BulkTripClassItem {
    classId: string;
    totalSeats: number;
}

export interface BulkTripItem {
    tripId: string;
    classes: BulkTripClassItem[];
}

export interface BulkSeatAvailabilityQuery {
    trips: BulkTripItem[];
    originStationId: string;
    destinationStationId: string;
    date: string;
}

export type AvailabilityValue = number | null;
export type AvailabilityResultMap = Map<string, AvailabilityValue>;
export type AvailabilityDictionary = { [key: string]: number };

interface InventoryGrpcService {
    getAvailability(data: {
        items: Array<{
            trip_id: string;
            origin_station_id: string;
            destination_station_id: string;
        }>;
    }): any;
}

@Injectable()
export class SeatAvailabilitySeam implements OnModuleInit {
    private readonly logger = new Logger(SeatAvailabilitySeam.name);
    private readonly DEADLINE_MS = 800;
    private readonly BASE_TTL_SECONDS = 45;
    private inventoryGrpc?: InventoryGrpcService;
    private readonly classCodeToIdCache = new Map<string, string>();

    constructor(
        private readonly tripsCache: TripsCacheService,
        @Optional()
        @InjectRepository(CoachClass)
        private readonly coachClassRepo?: Repository<CoachClass>,
        @Optional()
        @Inject('INVENTORY_PACKAGE')
        private readonly inventoryClient?: ClientGrpc,
    ) { }

    onModuleInit() {
        if (this.inventoryClient) {
            this.inventoryGrpc =
                this.inventoryClient.getService<InventoryGrpcService>('InventoryService');
        }
    }

    async getBulkAvailableSeats(
        query: BulkSeatAvailabilityQuery,
    ): Promise<AvailabilityResultMap> {
        if (query.trips.length === 0) {
            return new Map();
        }

        const tripIds = query.trips.map((t) => t.tripId);
        let versionedKey: string | null = null;

        try {
            versionedKey = await this.tripsCache.buildVersionedAvailabilityKey({
                originStationId: query.originStationId,
                destinationStationId: query.destinationStationId,
                date: query.date,
                tripIds,
            });

            const cached = await this.tripsCache.get<AvailabilityDictionary>(versionedKey);
            if (cached !== null) {
                return new Map(Object.entries(cached));
            }
        } catch (err: any) {
            this.logger.warn(
                `[DEGRADED] Redis unavailable during availability lookup: ${err?.message}`,
            );
        }

        this.tripsCache.recordInventoryFallback();
        const fresh = await this.fetchFromInventoryWithDeadline(query);

        if (fresh !== null) {
            if (versionedKey) {
                await this.tripsCache.set(versionedKey, fresh, {
                    ttlSeconds: this.BASE_TTL_SECONDS,
                });
            }
            return new Map(Object.entries(fresh));
        }

        this.tripsCache.recordUnknownDegraded();
        const unknownMap: AvailabilityResultMap = new Map();
        for (const trip of query.trips) {
            for (const cls of trip.classes) {
                unknownMap.set(`${trip.tripId}:${cls.classId}`, null);
            }
        }
        return unknownMap;
    }

    async getAvailableSeats(query: SeatAvailabilityQuery): Promise<AvailabilityValue> {
        const todayStr = new Date().toISOString().slice(0, 10);
        const availabilityMap = await this.getBulkAvailableSeats({
            trips: [
                {
                    tripId: query.tripId,
                    classes: [
                        {
                            classId: query.coachClassId,
                            totalSeats: query.totalClassSeats,
                        },
                    ],
                },
            ],
            originStationId: query.originStationId,
            destinationStationId: query.destinationStationId,
            date: todayStr,
        });

        const val = availabilityMap.get(`${query.tripId}:${query.coachClassId}`);
        return val === undefined ? null : val;
    }

    private async fetchFromInventoryWithDeadline(
        query: BulkSeatAvailabilityQuery,
    ): Promise<AvailabilityDictionary | null> {
        if (!this.inventoryGrpc) {
            return null;
        }

        try {
            const codeToId = await this.getClassCodeToIdMap();

            const response: {
                availability?: Array<{
                    trip_id: string;
                    class_code: string;
                    free_seats: number;
                }>;
            } = await firstValueFrom(
                this.inventoryGrpc
                    .getAvailability({
                        items: query.trips.map((t) => ({
                            trip_id: t.tripId,
                            origin_station_id: query.originStationId,
                            destination_station_id: query.destinationStationId,
                        })),
                    })
                    .pipe(timeout(this.DEADLINE_MS)),
            );

            const result: AvailabilityDictionary = {};
            for (const trip of query.trips) {
                for (const cls of trip.classes) {
                    result[`${trip.tripId}:${cls.classId}`] = null as any;
                }
            }

            for (const item of response?.availability ?? []) {
                const classId = codeToId.get(item.class_code);
                if (classId && `${item.trip_id}:${classId}` in result) {
                    result[`${item.trip_id}:${classId}`] = Number(item.free_seats);
                }
            }

            return result;
        } catch (error: any) {
            this.logger.warn(
                `[DEGRADED] Inventory gRPC call failed or timed out (${this.DEADLINE_MS}ms): ${error?.message}`,
            );
            return null;
        }
    }

    private async getClassCodeToIdMap() {
        if (this.classCodeToIdCache.size > 0) {
            return this.classCodeToIdCache;
        }
        if (!this.coachClassRepo) {
            return this.classCodeToIdCache;
        }

        const classes = await this.coachClassRepo.find();
        for (const cc of classes) {
            this.classCodeToIdCache.set(cc.code, cc.id);
        }
        return this.classCodeToIdCache;
    }
}