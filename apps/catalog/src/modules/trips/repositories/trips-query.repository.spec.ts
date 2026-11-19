import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { TripsQueryRepository } from './trips-query.repository';
import { ScheduledTrip, TripStatus } from '../entities/scheduled-trip.entity';
import { Station } from '../../stations/entities/station.entity';
import { TripFare } from '../entities/trip-fare.entity';
import { Coach } from '../entities/coach.entity';
import { ScheduleStop } from '../entities/schedule-stop.entity';

describe('TripsQueryRepository', () => {
    let repository: TripsQueryRepository;
    let dataSource: { getRepository: jest.Mock };

    let stationRepo: { findOne: jest.Mock };
    let tripRepo: { createQueryBuilder: jest.Mock; findOne: jest.Mock };
    let stopRepo: { createQueryBuilder: jest.Mock };
    let coachRepo: { createQueryBuilder: jest.Mock };
    let fareRepo: { find: jest.Mock };

    let tripQb: any;
    let stopQb: any;
    let coachQb: any;

    const STATION_ID = '11111111-1111-4111-8111-111111111111';
    const DEST_STATION_ID = '22222222-2222-4222-8222-222222222222';
    const TRIP_ID = '33333333-3333-4333-8333-333333333333';
    const SCHEDULE_ID = '44444444-4444-4444-8444-444444444444';
    const TRAIN_ID = '55555555-5555-4555-8555-555555555555';

    const createMockQb = () => ({
        innerJoinAndSelect: jest.fn().mockReturnThis(),
        innerJoin: jest.fn().mockReturnThis(),
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
        getOne: jest.fn().mockResolvedValue(null),
    });

    beforeEach(async () => {
        tripQb = createMockQb();
        stopQb = createMockQb();
        coachQb = createMockQb();

        stationRepo = { findOne: jest.fn() };
        tripRepo = {
            createQueryBuilder: jest.fn().mockReturnValue(tripQb),
            findOne: jest.fn(),
        };
        stopRepo = { createQueryBuilder: jest.fn().mockReturnValue(stopQb) };
        coachRepo = { createQueryBuilder: jest.fn().mockReturnValue(coachQb) };
        fareRepo = { find: jest.fn().mockResolvedValue([]) };

        dataSource = {
            getRepository: jest.fn().mockImplementation((entity) => {
                if (entity === Station) return stationRepo;
                if (entity === ScheduledTrip) return tripRepo;
                if (entity === ScheduleStop) return stopRepo;
                if (entity === Coach) return coachRepo;
                if (entity === TripFare) return fareRepo;
                return {};
            }),
        };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                TripsQueryRepository,
                { provide: DataSource, useValue: dataSource },
            ],
        }).compile();

        repository = module.get(TripsQueryRepository);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    describe('findActiveStation', () => {
        it('should query Station repository for active station by id', async () => {
            const mockStation = { id: STATION_ID, code: 'CAI', is_active: true };
            stationRepo.findOne.mockResolvedValue(mockStation);

            const result = await repository.findActiveStation(STATION_ID);

            expect(dataSource.getRepository).toHaveBeenCalledWith(Station);
            expect(stationRepo.findOne).toHaveBeenCalledWith({
                where: { id: STATION_ID, is_active: true },
            });
            expect(result).toEqual(mockStation);
        });
    });

    describe('findCandidateTrips', () => {
        it('should build candidate trips query without trainType filter when omitted', async () => {
            const mockTrips = [{ id: TRIP_ID }];
            tripQb.getMany.mockResolvedValue(mockTrips);

            const result = await repository.findCandidateTrips({
                originStationId: STATION_ID,
                destinationStationId: DEST_STATION_ID,
                startDate: '2026-11-18',
                endDate: '2026-11-22',
            });

            expect(tripRepo.createQueryBuilder).toHaveBeenCalledWith('trip');
            expect(tripQb.where).toHaveBeenCalledWith(
                'trip.serviceDate BETWEEN :startDate AND :endDate',
                { startDate: '2026-11-18', endDate: '2026-11-22' },
            );
            expect(tripQb.andWhere).toHaveBeenCalledWith(
                'trip.status IN (:...allowedStatuses)',
                { allowedStatuses: [TripStatus.SCHEDULED, TripStatus.DELAYED] },
            );
            expect(tripQb.andWhere).toHaveBeenCalledWith('schedule.isActive = true');
            expect(tripQb.andWhere).toHaveBeenCalledWith('train.isActive = true');
            expect(tripQb.andWhere).toHaveBeenCalledWith('originStop.stop_order < destStop.stop_order');
            expect(tripQb.andWhere).not.toHaveBeenCalledWith(
                'train.trainType = :trainType',
                expect.anything(),
            );
            expect(result).toEqual(mockTrips);
        });

        it('should apply uppercased trainType filter when provided', async () => {
            tripQb.getMany.mockResolvedValue([]);

            await repository.findCandidateTrips({
                originStationId: STATION_ID,
                destinationStationId: DEST_STATION_ID,
                startDate: '2026-11-18',
                endDate: '2026-11-22',
                trainType: 'vip',
            });

            expect(tripQb.andWhere).toHaveBeenCalledWith('train.trainType = :trainType', {
                trainType: 'VIP',
            });
        });
    });

    describe('findTripWithTrainById', () => {
        it('should query trip joined with train by tripId', async () => {
            const mockTrip = { id: TRIP_ID, train: { id: TRAIN_ID } };
            tripQb.getOne.mockResolvedValue(mockTrip);

            const result = await repository.findTripWithTrainById(TRIP_ID);

            expect(tripRepo.createQueryBuilder).toHaveBeenCalledWith('trip');
            expect(tripQb.innerJoinAndSelect).toHaveBeenCalledWith('trip.train', 'train');
            expect(tripQb.where).toHaveBeenCalledWith('trip.id = :tripId', { tripId: TRIP_ID });
            expect(result).toEqual(mockTrip);
        });
    });

    describe('findTripDetailsGraph', () => {
        it('should fetch stops, coaches, and effective segment fares when origin and destination are provided', async () => {
            const mockStops = [{ id: 'stop-1' }];
            const mockCoaches = [{ id: 'coach-1' }];
            const mockFares = [{ id: 'fare-1', pricePiasters: 35000 }];

            stopQb.getMany.mockResolvedValue(mockStops);
            coachQb.getMany.mockResolvedValue(mockCoaches);
            fareRepo.find.mockResolvedValue(mockFares);

            const result = await repository.findTripDetailsGraph({
                tripId: TRIP_ID,
                scheduleId: SCHEDULE_ID,
                trainId: TRAIN_ID,
                originStationId: STATION_ID,
                destinationStationId: DEST_STATION_ID,
            });

            expect(stopQb.where).toHaveBeenCalledWith('stop.scheduleId = :scheduleId', {
                scheduleId: SCHEDULE_ID,
            });
            expect(stopQb.orderBy).toHaveBeenCalledWith('stop.stopOrder', 'ASC');

            expect(coachQb.where).toHaveBeenCalledWith('coach.trainId = :trainId', {
                trainId: TRAIN_ID,
            });
            expect(coachQb.orderBy).toHaveBeenCalledWith('coach.coachNumber', 'ASC');

            expect(fareRepo.find).toHaveBeenCalledWith({
                where: {
                    tripId: TRIP_ID,
                    originStationId: STATION_ID,
                    destinationStationId: DEST_STATION_ID,
                    effectiveFrom: expect.anything(),
                },
                order: { effectiveFrom: 'ASC' },
            });

            expect(result).toEqual([mockStops, mockCoaches, mockFares]);
        });

        it('should skip querying TripFare and return empty fares array when segment stations are omitted', async () => {
            const mockStops = [{ id: 'stop-1' }];
            const mockCoaches = [{ id: 'coach-1' }];

            stopQb.getMany.mockResolvedValue(mockStops);
            coachQb.getMany.mockResolvedValue(mockCoaches);

            const result = await repository.findTripDetailsGraph({
                tripId: TRIP_ID,
                scheduleId: SCHEDULE_ID,
                trainId: TRAIN_ID,
            });

            expect(fareRepo.find).not.toHaveBeenCalled();
            expect(result).toEqual([mockStops, mockCoaches, []]);
        });
    });

    describe('findTripWithStopsById', () => {
        it('should find trip by id with schedule and schedule.stops relations', async () => {
            const mockTrip = { id: TRIP_ID, schedule: { stops: [] } };
            tripRepo.findOne.mockResolvedValue(mockTrip);

            const result = await repository.findTripWithStopsById(TRIP_ID);

            expect(tripRepo.findOne).toHaveBeenCalledWith({
                where: { id: TRIP_ID },
                relations: ['schedule', 'schedule.stops'],
            });
            expect(result).toEqual(mockTrip);
        });
    });
});