import { Logger } from '@nestjs/common';
import { ClientGrpc } from '@nestjs/microservices';
import { Repository } from 'typeorm';
import { of, throwError } from 'rxjs';
import { TripsCacheService } from '../trips-cache.service';
import { CoachClass } from '../entities/coach-class.entity';
import {
    BulkSeatAvailabilityQuery,
    SeatAvailabilitySeam,
} from './seat-availability.seam';

describe('SeatAvailabilitySeam', () => {
    let seam: SeatAvailabilitySeam;
    let tripsCacheMock: {
        buildVersionedAvailabilityKey: jest.Mock;
        get: jest.Mock;
        set: jest.Mock;
        recordInventoryFallback: jest.Mock;
        recordUnknownDegraded: jest.Mock;
    };
    let coachClassRepoMock: { find: jest.Mock };
    let inventoryGrpcMock: { getAvailability: jest.Mock };
    let inventoryClientMock: { getService: jest.Mock };

    const bulkQuery: BulkSeatAvailabilityQuery = {
        originStationId: 'CAI-RMS',
        destinationStationId: 'ALX-SDG',
        date: '2026-12-15',
        trips: [
            {
                tripId: 'trip-905',
                classes: [
                    { classId: 'cls-first', totalSeats: 40 },
                    { classId: 'cls-second', totalSeats: 80 },
                ],
            },
        ],
    };

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

        tripsCacheMock = {
            buildVersionedAvailabilityKey: jest
                .fn()
                .mockResolvedValue('avail:CAI-RMS:ALX-SDG:2026-12-15:v1'),
            get: jest.fn().mockResolvedValue(null),
            set: jest.fn().mockResolvedValue(undefined),
            recordInventoryFallback: jest.fn(),
            recordUnknownDegraded: jest.fn(),
        };

        coachClassRepoMock = {
            find: jest.fn().mockResolvedValue([
                { id: 'cls-first', code: 'FIRST_AC' },
                { id: 'cls-second', code: 'SECOND_AC' },
            ]),
        };

        inventoryGrpcMock = {
            getAvailability: jest.fn().mockReturnValue(
                of({
                    availability: [
                        { trip_id: 'trip-905', class_code: 'FIRST_AC', free_seats: 14 },
                        { trip_id: 'trip-905', class_code: 'SECOND_AC', free_seats: 27 },
                    ],
                }),
            ),
        };

        inventoryClientMock = {
            getService: jest.fn().mockReturnValue(inventoryGrpcMock),
        };

        seam = new SeatAvailabilitySeam(
            tripsCacheMock as unknown as TripsCacheService,
            coachClassRepoMock as unknown as Repository<CoachClass>,
            inventoryClientMock as unknown as ClientGrpc,
        );

        seam.onModuleInit();
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('onModuleInit', () => {
        it('should resolve InventoryService from INVENTORY_PACKAGE client when provided', () => {
            expect(inventoryClientMock.getService).toHaveBeenCalledWith('InventoryService');
        });

        it('should handle missing optional inventoryClient gracefully', () => {
            const standaloneSeam = new SeatAvailabilitySeam(
                tripsCacheMock as unknown as TripsCacheService,
            );
            expect(() => standaloneSeam.onModuleInit()).not.toThrow();
        });
    });

    describe('getBulkAvailableSeats', () => {
        it('should return empty map immediately when trips list is empty', async () => {
            const result = await seam.getBulkAvailableSeats({
                ...bulkQuery,
                trips: [],
            });

            expect(result).toEqual(new Map());
            expect(tripsCacheMock.buildVersionedAvailabilityKey).not.toHaveBeenCalled();
            expect(inventoryGrpcMock.getAvailability).not.toHaveBeenCalled();
        });

        it('should return cached availability map on cache hit without calling InventoryService', async () => {
            tripsCacheMock.get.mockResolvedValueOnce({
                'trip-905:cls-first': 22,
                'trip-905:cls-second': 50,
            });

            const result = await seam.getBulkAvailableSeats(bulkQuery);

            expect(tripsCacheMock.buildVersionedAvailabilityKey).toHaveBeenCalledWith({
                originStationId: 'CAI-RMS',
                destinationStationId: 'ALX-SDG',
                date: '2026-12-15',
                tripIds: ['trip-905'],
            });
            expect(tripsCacheMock.get).toHaveBeenCalledWith(
                'avail:CAI-RMS:ALX-SDG:2026-12-15:v1',
            );
            expect(result).toBeInstanceOf(Map);
            expect(result.get('trip-905:cls-first')).toBe(22);
            expect(result.get('trip-905:cls-second')).toBe(50);
            expect(tripsCacheMock.recordInventoryFallback).not.toHaveBeenCalled();
            expect(inventoryGrpcMock.getAvailability).not.toHaveBeenCalled();
        });

        it('should warn and fall back to inventory gRPC when Redis throws an error', async () => {
            const warnSpy = jest.spyOn(Logger.prototype, 'warn');
            tripsCacheMock.buildVersionedAvailabilityKey.mockRejectedValueOnce(
                new Error('Redis connection refused'),
            );

            const result = await seam.getBulkAvailableSeats(bulkQuery);

            expect(warnSpy).toHaveBeenCalledWith(
                '[DEGRADED] Redis unavailable during availability lookup: Redis connection refused',
            );
            expect(tripsCacheMock.recordInventoryFallback).toHaveBeenCalledTimes(1);
            expect(result.get('trip-905:cls-first')).toBe(14);
            expect(result.get('trip-905:cls-second')).toBe(27);
        });

        it('should fetch from Inventory gRPC on cache miss, cache class mappings, store in Redis with 45s TTL, and return map', async () => {
            const result = await seam.getBulkAvailableSeats(bulkQuery);

            expect(tripsCacheMock.recordInventoryFallback).toHaveBeenCalledTimes(1);
            expect(coachClassRepoMock.find).toHaveBeenCalledTimes(1);
            expect(inventoryGrpcMock.getAvailability).toHaveBeenCalledWith({
                items: [
                    {
                        trip_id: 'trip-905',
                        origin_station_id: 'CAI-RMS',
                        destination_station_id: 'ALX-SDG',
                    },
                ],
            });
            expect(tripsCacheMock.set).toHaveBeenCalledWith(
                'avail:CAI-RMS:ALX-SDG:2026-12-15:v1',
                {
                    'trip-905:cls-first': 14,
                    'trip-905:cls-second': 27,
                },
                { ttlSeconds: 45 },
            );
            expect(result.get('trip-905:cls-first')).toBe(14);
            expect(result.get('trip-905:cls-second')).toBe(27);

            // Second call should reuse in-memory classCodeToIdCache without hitting coachClassRepo again
            tripsCacheMock.get.mockResolvedValueOnce(null);
            await seam.getBulkAvailableSeats(bulkQuery);
            expect(coachClassRepoMock.find).toHaveBeenCalledTimes(1);
        });

        it('should record unknown degraded state and return null values for all trip/class pairs when gRPC fails or client is absent', async () => {
            const warnSpy = jest.spyOn(Logger.prototype, 'warn');
            inventoryGrpcMock.getAvailability.mockReturnValueOnce(
                throwError(() => new Error('gRPC deadline exceeded')),
            );

            const result = await seam.getBulkAvailableSeats(bulkQuery);

            expect(warnSpy).toHaveBeenCalledWith(
                '[DEGRADED] Inventory gRPC call failed or timed out (800ms): gRPC deadline exceeded',
            );
            expect(tripsCacheMock.recordUnknownDegraded).toHaveBeenCalledTimes(1);
            expect(tripsCacheMock.set).not.toHaveBeenCalled();
            expect(result.get('trip-905:cls-first')).toBeNull();
            expect(result.get('trip-905:cls-second')).toBeNull();
        });
    });

    describe('getAvailableSeats', () => {
        it('should delegate to getBulkAvailableSeats using current UTC date and return seat count or null', async () => {
            const expectedDate = new Date().toISOString().slice(0, 10);
            const bulkSpy = jest.spyOn(seam, 'getBulkAvailableSeats');

            const count = await seam.getAvailableSeats({
                tripId: 'trip-905',
                coachClassId: 'cls-first',
                originStationId: 'CAI-RMS',
                destinationStationId: 'ALX-SDG',
                totalClassSeats: 40,
            });

            expect(bulkSpy).toHaveBeenCalledWith({
                trips: [
                    {
                        tripId: 'trip-905',
                        classes: [{ classId: 'cls-first', totalSeats: 40 }],
                    },
                ],
                originStationId: 'CAI-RMS',
                destinationStationId: 'ALX-SDG',
                date: expectedDate,
            });
            expect(count).toBe(14);

            bulkSpy.mockResolvedValueOnce(new Map());
            const missingCount = await seam.getAvailableSeats({
                tripId: 'trip-905',
                coachClassId: 'cls-unknown',
                originStationId: 'CAI-RMS',
                destinationStationId: 'ALX-SDG',
                totalClassSeats: 40,
            });
            expect(missingCount).toBeNull();
        });
    });
});