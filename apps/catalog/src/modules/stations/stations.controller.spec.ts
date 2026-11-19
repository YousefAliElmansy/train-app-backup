import { Test, TestingModule } from '@nestjs/testing';
import { Metadata } from '@grpc/grpc-js';
import { StationsController } from './stations.controller';
import { StationsService } from './stations.service';

describe('StationsController', () => {
    let controller: StationsController;
    let stationsService: jest.Mocked<StationsService>;

    beforeEach(async () => {
        const mockStationsService = {
            getStations: jest.fn(),
        };

        const module: TestingModule = await Test.createTestingModule({
            controllers: [StationsController],
            providers: [
                { provide: StationsService, useValue: mockStationsService },
            ],
        }).compile();

        controller = module.get(StationsController);
        stationsService = module.get(StationsService);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    it('should be defined', () => {
        expect(controller).toBeDefined();
    });

    it('should use data.language when explicitly provided, overriding metadata x-language', async () => {
        const metadata = new Metadata();
        metadata.set('x-language', 'ar');

        const expected = { governorates: [{ id: 'gov-1', code: 'CAI', name: 'Cairo', stations: [] }] };
        stationsService.getStations.mockResolvedValue(expected);

        const result = await controller.getStations(
            { query: 'Cairo', language: 'en' },
            metadata,
        );

        expect(stationsService.getStations).toHaveBeenCalledTimes(1);
        expect(stationsService.getStations).toHaveBeenCalledWith({
            query: 'Cairo',
            language: 'en',
        });
        expect(result).toEqual(expected);
    });

    it('should fallback to x-language from gRPC metadata when data.language is omitted', async () => {
        const metadata = new Metadata();
        metadata.set('x-language', 'en');

        stationsService.getStations.mockResolvedValue({ governorates: [] });

        await controller.getStations({ query: 'Alex' }, metadata);

        expect(stationsService.getStations).toHaveBeenCalledWith({
            query: 'Alex',
            language: 'en',
        });
    });

    it('should default language to "ar" when both data.language and metadata x-language are absent', async () => {
        stationsService.getStations.mockResolvedValue({ governorates: [] });

        await controller.getStations({});

        expect(stationsService.getStations).toHaveBeenCalledWith({
            query: undefined,
            language: 'ar',
        });
    });
});