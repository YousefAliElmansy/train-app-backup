import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { OutboxService } from 'libs/outbox/src';
import { TripSchedulerService } from './trip-scheduler.service';
import { Schedule } from '../entities/schedule.entity';
import { ScheduledTrip, TripStatus } from '../entities/scheduled-trip.entity';
import { TripFare } from '../entities/trip-fare.entity';
import { CoachClass } from '../entities/coach-class.entity';
import { CairoTimeHelper } from '../helpers/cairo-time.helper';

describe('TripSchedulerService', () => {
    let service: TripSchedulerService;
    let outboxService: jest.Mocked<OutboxService>;
    let scheduleRepo: { find: jest.Mock };
    let coachClassRepo: { find: jest.Mock };
    let manager: {
        findOne: jest.Mock;
        create: jest.Mock;
        save: jest.Mock;
    };
    let dataSource: {
        getRepository: jest.Mock;
        transaction: jest.Mock;
    };

    const COACH_CLASSES = [
        { id: 'cls-first', code: 'FIRST_AC' },
        { id: 'cls-second', code: 'SECOND_AC' },
        { id: 'cls-third', code: 'THIRD_DYNAMIC' },
    ];

    const mockSchedule = {
        id: 'sched-1',
        trainId: 'train-1',
        isActive: true,
        train: {
            id: 'train-1',
            trainNumber: '980',
            coaches: [
                {
                    id: 'coach-1',
                    coachNumber: 1,
                    coachClassId: 'cls-first',
                    coachClass: { code: 'FIRST_AC' },
                    seatLayout: '2+2',
                    seatCount: 2,
                    seats: [
                        {
                            id: 'seat-1',
                            seatNumber: '1A',
                            rowNumber: 1,
                            seatColumn: 'A',
                            position: 'WINDOW',
                            adjacentSeatNumber: '1B',
                        },
                    ],
                },
                {
                    id: 'coach-2',
                    coachNumber: 2,
                    coachClassId: 'cls-second',
                    coachClass: { code: 'SECOND_AC' },
                    seatLayout: '2+2',
                    seatCount: 1,
                    seats: [],
                },
            ],
        },
        // Intentionally unsorted to verify stopOrder sorting
        stops: [
            { stationId: 'st-asw', stopOrder: 3, arrivalTime: '08:00:00', departureTime: null, dayOffset: 1 },
            { stationId: 'st-cai', stopOrder: 1, arrivalTime: null, departureTime: '20:00:00', dayOffset: 0 },
            { stationId: 'st-ast', stopOrder: 2, arrivalTime: '01:15:00', departureTime: '01:25:00', dayOffset: 1 },
        ],
    };

    beforeEach(async () => {
        jest.spyOn(CairoTimeHelper, 'getNowInfo').mockReturnValue({
            cairoDateStr: '2026-11-19',
            cairoMinutesNow: 5,
        } as any);

        scheduleRepo = { find: jest.fn().mockResolvedValue([]) };
        coachClassRepo = { find: jest.fn().mockResolvedValue(COACH_CLASSES) };

        let tripCounter = 0;
        manager = {
            findOne: jest.fn().mockResolvedValue(null),
            create: jest.fn().mockImplementation((_entity, dto) => ({ ...dto })),
            save: jest.fn().mockImplementation((entity, data) => {
                if (entity === ScheduledTrip) {
                    tripCounter += 1;
                    return Promise.resolve({ id: `trip-${tripCounter}`, ...data });
                }
                return Promise.resolve(data);
            }),
        };

        dataSource = {
            getRepository: jest.fn().mockImplementation((entity) => {
                if (entity === Schedule) return scheduleRepo;
                if (entity === CoachClass) return coachClassRepo;
                return {};
            }),
            transaction: jest.fn().mockImplementation((cb) => cb(manager)),
        };

        const mockOutbox = {
            emit: jest.fn().mockResolvedValue(undefined),
        };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                TripSchedulerService,
                { provide: DataSource, useValue: dataSource },
                { provide: OutboxService, useValue: mockOutbox },
            ],
        }).compile();

        service = module.get(TripSchedulerService);
        outboxService = module.get(OutboxService);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('should return 0 immediately when there are no active schedules', async () => {
        scheduleRepo.find.mockResolvedValue([]);

        const created = await service.generateRollingWindowTrips();

        expect(created).toBe(0);
        expect(coachClassRepo.find).not.toHaveBeenCalled();
        expect(dataSource.transaction).not.toHaveBeenCalled();
        expect(outboxService.emit).not.toHaveBeenCalled();
    });

    it('should skip dates that already have a scheduled trip and only publish missing ones', async () => {
        scheduleRepo.find.mockResolvedValue([mockSchedule]);
        // Only day 0 exists already; days 1..29 should be created (29 trips)
        manager.findOne.mockImplementation((_entity, { where }) => {
            if (where.serviceDate === '2026-11-19') {
                return Promise.resolve({ id: 'existing-trip' });
            }
            return Promise.resolve(null);
        });

        const created = await service.generateRollingWindowTrips();

        expect(created).toBe(29);
        expect(dataSource.transaction).toHaveBeenCalledTimes(30);
        expect(outboxService.emit).toHaveBeenCalledTimes(29);
    });

    it('should create trip, compute segment fares per hop and class, and emit catalog.trip.published outbox event', async () => {
        scheduleRepo.find.mockResolvedValue([mockSchedule]);
        // Existing for all days except day 0 ('2026-11-19')
        manager.findOne.mockImplementation((_entity, { where }) => {
            if (where.serviceDate === '2026-11-19') return Promise.resolve(null);
            return Promise.resolve({ id: 'already-exists' });
        });

        const created = await service.generateRollingWindowTrips();

        expect(created).toBe(1);

        // Verify ScheduledTrip saved
        expect(manager.save).toHaveBeenCalledWith(
            ScheduledTrip,
            expect.objectContaining({
                scheduleId: 'sched-1',
                trainId: 'train-1',
                serviceDate: '2026-11-19',
                status: TripStatus.SCHEDULED,
                delayMinutes: 0,
            }),
        );

        // 3 stops -> 3 pairs: (CAI->AST, dist 1), (CAI->ASW, dist 2), (AST->ASW, dist 1)
        // 2 classes (FIRST_AC: 9000/hop, SECOND_AC: 6000/hop) -> 6 TripFare rows
        const fareSaveCall = manager.save.mock.calls.find(([entity]) => entity === TripFare);
        expect(fareSaveCall).toBeDefined();
        const savedFares = fareSaveCall![1];
        expect(savedFares).toHaveLength(6);
        expect(savedFares).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    tripId: 'trip-1',
                    coachClassId: 'cls-first',
                    originStationId: 'st-cai',
                    destinationStationId: 'st-ast',
                    pricePiasters: 9000,
                }),
                expect.objectContaining({
                    tripId: 'trip-1',
                    coachClassId: 'cls-first',
                    originStationId: 'st-cai',
                    destinationStationId: 'st-asw',
                    pricePiasters: 18000, // 2 hops * 9000
                }),
                expect.objectContaining({
                    tripId: 'trip-1',
                    coachClassId: 'cls-second',
                    originStationId: 'st-ast',
                    destinationStationId: 'st-asw',
                    pricePiasters: 6000,
                }),
            ]),
        );

        // Verify Outbox event payload with sorted stops and mapped coaches/seats
        expect(outboxService.emit).toHaveBeenCalledWith(
            manager,
            expect.objectContaining({
                eventType: 'catalog.trip.published',
                eventVersion: 1,
                exchange: 'enr.events',
                routingKey: 'catalog.trip.published',
                aggregateType: 'ScheduledTrip',
                aggregateId: 'trip-1',
                aggregateVersion: 1,
                headers: expect.objectContaining({
                    correlationId: expect.any(String),
                    source: 'catalog-service',
                }),
                payload: expect.objectContaining({
                    tripId: 'trip-1',
                    scheduleId: 'sched-1',
                    trainId: 'train-1',
                    trainNumber: '980',
                    serviceDate: '2026-11-19',
                    stops: [
                        expect.objectContaining({ stationId: 'st-cai', stopOrder: 1 }),
                        expect.objectContaining({ stationId: 'st-ast', stopOrder: 2 }),
                        expect.objectContaining({ stationId: 'st-asw', stopOrder: 3 }),
                    ],
                    coaches: expect.arrayContaining([
                        expect.objectContaining({
                            coachId: 'coach-1',
                            coachClassCode: 'FIRST_AC',
                            seats: [
                                expect.objectContaining({
                                    seatId: 'seat-1',
                                    seatNumber: '1A',
                                }),
                            ],
                        }),
                    ]),
                }),
            }),
        );
    });

    it('should run generateRollingWindowTrips when handleDailyTripGeneration cron triggers', async () => {
        const spy = jest.spyOn(service, 'generateRollingWindowTrips').mockResolvedValue(4);

        await service.handleDailyTripGeneration();

        expect(spy).toHaveBeenCalledTimes(1);
    });
});