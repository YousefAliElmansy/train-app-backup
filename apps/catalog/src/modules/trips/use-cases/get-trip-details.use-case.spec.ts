import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { GetTripDetailsUseCase } from './get-trip-details.use-case';
import { SearchTripsValidator } from '../validators/search-trips.validator';
import { TripSearchMapper } from '../helpers/trip-search.mapper';

describe('GetTripDetailsUseCase', () => {
    let useCase: GetTripDetailsUseCase;
    let tripsRepo: any;
    let tripsCache: any;
    let validator: SearchTripsValidator;

    const TRIP_ID = '22222222-2222-4222-8222-222222222222';
    const ORIGIN_ID = 'd6b1a41f-a5f5-45c7-b26d-e05a96e548b0';
    const DEST_ID = 'f5bc00ab-cafd-4fb0-98cc-65d4d4c58dff';

    beforeEach(() => {
        tripsRepo = {
            findTripWithTrainById: jest.fn(),
            findTripDetailsGraph: jest.fn(),
        };

        tripsCache = {
            buildTripDetailsKey: jest.fn().mockReturnValue('catalog:v1:trips:details:mock'),
            buildTripEpochKey: jest.fn().mockReturnValue('catalog:v1:epoch:trip:mock'),
            getOrLoad: jest.fn((_opts, loader) => loader()),
        };

        validator = new SearchTripsValidator();

        useCase = new GetTripDetailsUseCase(tripsRepo, tripsCache, validator);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('should include station tags when origin and destination stations are provided', async () => {
        tripsRepo.findTripWithTrainById.mockResolvedValue({
            id: TRIP_ID,
            scheduleId: 'sched-1',
            trainId: 'train-1',
        });
        tripsRepo.findTripDetailsGraph.mockResolvedValue([
            [
                { stationId: ORIGIN_ID, stopOrder: 1 },
                { stationId: DEST_ID, stopOrder: 2 },
            ],
            [],
            [],
        ]);
        jest.spyOn(TripSearchMapper, 'mapTripDetails').mockReturnValue({ trip_id: TRIP_ID } as any);

        const res = await useCase.execute({
            trip_id: TRIP_ID,
            origin_station_id: ORIGIN_ID,
            destination_station_id: DEST_ID,
            language: 'en',
        });

        expect(tripsCache.getOrLoad).toHaveBeenCalledWith(
            expect.objectContaining({
                tags: [
                    `tag:trip:${TRIP_ID}`,
                    `tag:station:${ORIGIN_ID}`,
                    `tag:station:${DEST_ID}`,
                ],
            }),
            expect.any(Function),
        );
        expect(res).toEqual({ trip_id: TRIP_ID });
    });

    it('should only include trip tag when segment stations are omitted', async () => {
        tripsRepo.findTripWithTrainById.mockResolvedValue({
            id: TRIP_ID,
            scheduleId: 'sched-1',
            trainId: 'train-1',
        });
        tripsRepo.findTripDetailsGraph.mockResolvedValue([[], [], []]);
        jest.spyOn(TripSearchMapper, 'mapTripDetails').mockReturnValue({ trip_id: TRIP_ID } as any);

        await useCase.execute({ trip_id: TRIP_ID });

        expect(tripsCache.getOrLoad).toHaveBeenCalledWith(
            expect.objectContaining({
                tags: [`tag:trip:${TRIP_ID}`],
            }),
            expect.any(Function),
        );
    });

    it('should throw INVALID_ARGUMENT if only one of origin or destination station is provided', async () => {
        await expect(
            useCase.execute({
                trip_id: TRIP_ID,
                origin_station_id: ORIGIN_ID,
            }),
        ).rejects.toThrow(RpcException);
    });

    it('should throw NOT_FOUND if trip does not exist', async () => {
        tripsRepo.findTripWithTrainById.mockResolvedValue(null);

        await expect(
            useCase.execute({ trip_id: TRIP_ID }),
        ).rejects.toMatchObject({
            error: { code: GrpcStatus.NOT_FOUND },
        });
    });
});