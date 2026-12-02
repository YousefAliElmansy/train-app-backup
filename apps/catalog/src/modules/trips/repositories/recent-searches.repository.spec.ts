import { RecentSearchesRepository } from './recent-searches.repository';
import { CairoTimeHelper } from '../helpers/cairo-time.helper';

describe('RecentSearchesRepository', () => {
    let repository: RecentSearchesRepository;
    let dataSource: any;
    let cacheService: any;
    let managerMock: any;

    const baseParams = {
        userId: 'user-uuid-1',
        originStationId: 'd6b1a41f-a5f5-45c7-b26d-e05a96e548b0',
        destinationStationId: 'f5bc00ab-cafd-4fb0-98cc-65d4d4c58dff',
        departureDate: '2026-11-25',
        returnDate: null,
        isRoundTrip: false,
        coachClass: 'first_ac',
        passengers: 2,
        trainNumber: ' 901 ',
    };

    beforeEach(() => {
        managerMock = {
            query: jest.fn().mockResolvedValue(undefined),
        };

        dataSource = {
            transaction: jest.fn((cb) => cb(managerMock)),
            getRepository: jest.fn(),
        };

        cacheService = {
            acquireLock: jest.fn().mockResolvedValue(true),
        };

        repository = new RecentSearchesRepository(dataSource, cacheService);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('recordSearchSafely', () => {
        it('should skip DB transaction if Redis dedup lock is already held', async () => {
            cacheService.acquireLock.mockResolvedValue(false);

            await repository.recordSearchSafely(baseParams);

            expect(cacheService.acquireLock).toHaveBeenCalledWith(
                expect.stringContaining('recent:dedup:user-uuid-1:'),
                '1',
                180_000,
            );
            expect(dataSource.transaction).not.toHaveBeenCalled();
        });

        it('should execute advisory lock, upsert, and trim to max 5 records when dedup lock succeeds', async () => {
            cacheService.acquireLock.mockResolvedValue(true);

            await repository.recordSearchSafely(baseParams);

            expect(dataSource.transaction).toHaveBeenCalledTimes(1);
            expect(managerMock.query).toHaveBeenCalledTimes(3);

            // 1. Advisory lock
            expect(managerMock.query).toHaveBeenNthCalledWith(
                1,
                expect.stringContaining('pg_advisory_xact_lock'),
                ['user-uuid-1'],
            );

            // 2. Normalized upsert
            expect(managerMock.query).toHaveBeenNthCalledWith(
                2,
                expect.stringContaining('INSERT INTO recent_searches'),
                [
                    'user-uuid-1',
                    baseParams.originStationId,
                    baseParams.destinationStationId,
                    '2026-11-25',
                    null,
                    false,
                    'FIRST_AC',
                    2,
                    '901',
                ],
            );

            // 3. Keep only top 5
            expect(managerMock.query).toHaveBeenNthCalledWith(
                3,
                expect.stringContaining('DELETE FROM recent_searches'),
                ['user-uuid-1', 5],
            );
        });

        it('should gracefully degrade to DB write if Redis acquireLock throws', async () => {
            cacheService.acquireLock.mockRejectedValue(new Error('Redis timeout'));

            await expect(repository.recordSearchSafely(baseParams)).resolves.toBeUndefined();
            expect(dataSource.transaction).toHaveBeenCalledTimes(1);
        });

        it('should do nothing when userId is empty', async () => {
            await repository.recordSearchSafely({ ...baseParams, userId: '' });

            expect(cacheService.acquireLock).not.toHaveBeenCalled();
            expect(dataSource.transaction).not.toHaveBeenCalled();
        });
    });

    describe('findByUserId', () => {
        it('should localize stations, resolve coach class name, and clear stale dates', async () => {
            jest.spyOn(CairoTimeHelper, 'getNowInfo').mockReturnValue({
                cairoDateStr: '2026-11-21',
                cairoMinutesNow: 600,
            });

            const qbMock = {
                innerJoinAndSelect: jest.fn().mockReturnThis(),
                where: jest.fn().mockReturnThis(),
                andWhere: jest.fn().mockReturnThis(),
                orderBy: jest.fn().mockReturnThis(),
                limit: jest.fn().mockReturnThis(),
                getMany: jest.fn().mockResolvedValue([
                    {
                        id: 'rs-future',
                        departureDate: '2026-11-25',
                        returnDate: '2026-11-28',
                        isRoundTrip: true,
                        coachClass: 'FIRST_AC',
                        passengers: 2,
                        trainNumber: '901',
                        searchedAt: new Date('2026-11-21T10:00:00.000Z'),
                        originStation: { id: 's1', code: 'CAI', name_ar: 'القاهرة', name_en: 'Cairo', city_ar: 'القاهرة', city_en: 'Cairo' },
                        destinationStation: { id: 's2', code: 'ALX', name_ar: 'الإسكندرية', name_en: 'Alexandria', city_ar: 'الإسكندرية', city_en: 'Alexandria' },
                    },
                    {
                        id: 'rs-past',
                        departureDate: '2026-11-18', // أقدم من cairoDateStr
                        returnDate: '2026-11-20',
                        isRoundTrip: true,
                        coachClass: 'SECOND_AC',
                        passengers: 1,
                        trainNumber: '',
                        searchedAt: new Date('2026-11-17T10:00:00.000Z'),
                        originStation: { id: 's1', code: 'CAI', name_ar: 'القاهرة', name_en: 'Cairo', city_ar: 'القاهرة', city_en: 'Cairo' },
                        destinationStation: { id: 's2', code: 'ALX', name_ar: 'الإسكندرية', name_en: 'Alexandria', city_ar: 'الإسكندرية', city_en: 'Alexandria' },
                    },
                ]),
            };

            dataSource.getRepository.mockImplementation((entity: any) => {
                if (entity.name === 'RecentSearch') {
                    return { createQueryBuilder: () => qbMock };
                }
                return {
                    find: jest.fn().mockResolvedValue([
                        { code: 'FIRST_AC', nameAr: 'أولى مكيفة', nameEn: 'First AC' },
                        { code: 'SECOND_AC', nameAr: 'ثانية مكيفة', nameEn: 'Second AC' },
                    ]),
                };
            });

            const results = await repository.findByUserId('user-uuid-1', 'ar');

            expect(results).toHaveLength(2);
            expect(results[0]).toMatchObject({
                id: 'rs-future',
                departure_date: '2026-11-25',
                return_date: '2026-11-28',
                coach_class_name: 'أولى مكيفة',
            });
            expect(results[1]).toMatchObject({
                id: 'rs-past',
                departure_date: '',
                return_date: '',
                coach_class_name: 'ثانية مكيفة',
            });
        });
    });
});