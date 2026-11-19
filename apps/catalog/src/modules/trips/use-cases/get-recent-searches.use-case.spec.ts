import { Test, TestingModule } from '@nestjs/testing';
import { GetRecentSearchesUseCase } from './get-recent-searches.use-case';
import { RecentSearchesRepository } from '../repositories/recent-searches.repository';

describe('GetRecentSearchesUseCase', () => {
    let useCase: GetRecentSearchesUseCase;
    let recentSearchesRepo: jest.Mocked<RecentSearchesRepository>;

    const mockItems = [
        {
            id: '11111111-1111-1111-1111-111111111111',
            origin_station_id: 'd6b1a41f-a5f5-45c7-b26d-e05a96e548b0',
            origin_station_name: 'القاهرة',
            destination_station_id: '73c7afc9-6c78-4fb2-ae11-22aa9598051d',
            destination_station_name: 'أسوان',
            departure_date: '2026-11-20',
            return_date: null,
            is_round_trip: false,
            coach_class: 'FIRST_AC',
            passengers: 1,
            train_number: '',
        },
    ];

    beforeEach(async () => {
        const mockRepo = {
            findByUserId: jest.fn(),
        };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                GetRecentSearchesUseCase,
                {
                    provide: RecentSearchesRepository,
                    useValue: mockRepo,
                },
            ],
        }).compile();

        useCase = module.get<GetRecentSearchesUseCase>(GetRecentSearchesUseCase);
        recentSearchesRepo = module.get(RecentSearchesRepository);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    it('should be defined', () => {
        expect(useCase).toBeDefined();
    });

    it('should default language to "ar" when language is omitted', async () => {
        recentSearchesRepo.findByUserId.mockResolvedValue(mockItems as any);

        const result = await useCase.execute({
            user_id: 'user-123',
        });

        expect(recentSearchesRepo.findByUserId).toHaveBeenCalledTimes(1);
        expect(recentSearchesRepo.findByUserId).toHaveBeenCalledWith('user-123', 'ar');
        expect(result).toEqual({ items: mockItems });
    });

    it('should pass "en" when language is "en" or "EN"', async () => {
        recentSearchesRepo.findByUserId.mockResolvedValue(mockItems as any);

        const result = await useCase.execute({
            user_id: 'user-123',
            language: 'EN',
        });

        expect(recentSearchesRepo.findByUserId).toHaveBeenCalledWith('user-123', 'en');
        expect(result).toEqual({ items: mockItems });
    });

    it('should fallback to "ar" when an unsupported language is provided', async () => {
        recentSearchesRepo.findByUserId.mockResolvedValue([]);

        const result = await useCase.execute({
            user_id: 'user-123',
            language: 'fr',
        });

        expect(recentSearchesRepo.findByUserId).toHaveBeenCalledWith('user-123', 'ar');
        expect(result).toEqual({ items: [] });
    });

    it('should propagate errors thrown by RecentSearchesRepository', async () => {
        recentSearchesRepo.findByUserId.mockRejectedValue(new Error('DB connection failed'));

        await expect(
            useCase.execute({
                user_id: 'user-123',
                language: 'ar',
            }),
        ).rejects.toThrow('DB connection failed');
    });
});