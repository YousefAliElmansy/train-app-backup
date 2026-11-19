import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { RecentSearchesRepository } from './recent-searches.repository';
import { RecentSearch } from '../entities/recent-search.entity';
import { CoachClass } from '../entities/coach-class.entity';
import { CairoTimeHelper } from '../helpers/cairo-time.helper';

describe('RecentSearchesRepository', () => {
    let repository: RecentSearchesRepository;
    let dataSource: {
        transaction: jest.Mock;
        getRepository: jest.Mock;
    };
    let manager: { query: jest.Mock };
    let recentSearchQb: any;
    let coachClassRepo: { find: jest.Mock };

    const USER_ID = '11111111-1111-4111-8111-111111111111';
    const CAI_ID = '22222222-2222-4222-8222-222222222222';
    const ASW_ID = '33333333-3333-4333-8333-333333333333';

    beforeEach(async () => {
        jest.spyOn(CairoTimeHelper, 'getNowInfo').mockReturnValue({
            cairoDateStr: '2026-11-20',
            cairoMinutesNow: 600,
        } as any);

        manager = {
            query: jest.fn().mockResolvedValue(undefined),
        };

        recentSearchQb = {
            innerJoinAndSelect: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            limit: jest.fn().mockReturnThis(),
            getMany: jest.fn().mockResolvedValue([]),
        };

        coachClassRepo = {
            find: jest.fn().mockResolvedValue([
                { code: 'FIRST_AC', nameEn: 'First Class AC', nameAr: 'أولى مكيفة' },
                { code: 'SECOND_AC', nameEn: 'Second Class AC', nameAr: 'ثانية مكيفة' },
            ]),
        };

        dataSource = {
            transaction: jest.fn().mockImplementation((cb) => cb(manager)),
            getRepository: jest.fn().mockImplementation((entity) => {
                if (entity === RecentSearch) {
                    return { createQueryBuilder: jest.fn().mockReturnValue(recentSearchQb) };
                }
                if (entity === CoachClass) {
                    return coachClassRepo;
                }
                return {};
            }),
        };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                RecentSearchesRepository,
                { provide: DataSource, useValue: dataSource },
            ],
        }).compile();

        repository = module.get(RecentSearchesRepository);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('recordSearchSafely', () => {
        it('should return early without opening a transaction when userId is empty', async () => {
            await repository.recordSearchSafely({
                userId: '',
                originStationId: CAI_ID,
                destinationStationId: ASW_ID,
                departureDate: '2026-11-25',
                isRoundTrip: false,
                coachClass: 'FIRST_AC',
                passengers: 1,
            });

            expect(dataSource.transaction).not.toHaveBeenCalled();
        });

        it('should acquire advisory lock, upsert normalized search record, and prune records beyond 5', async () => {
            await repository.recordSearchSafely({
                userId: USER_ID,
                originStationId: CAI_ID,
                destinationStationId: ASW_ID,
                departureDate: '2026-11-25',
                returnDate: '2026-11-28',
                isRoundTrip: true,
                coachClass: '  first_ac  ',
                passengers: 2,
                trainNumber: '  980  ',
            });

            expect(dataSource.transaction).toHaveBeenCalledTimes(1);
            expect(manager.query).toHaveBeenCalledTimes(3);

            // 1. Advisory lock
            expect(manager.query).toHaveBeenNthCalledWith(
                1,
                expect.stringContaining('pg_advisory_xact_lock'),
                [USER_ID],
            );

            // 2. Upsert query with normalized values
            expect(manager.query).toHaveBeenNthCalledWith(
                2,
                expect.stringContaining('INSERT INTO recent_searches'),
                [
                    USER_ID,
                    CAI_ID,
                    ASW_ID,
                    '2026-11-25',
                    '2026-11-28',
                    true,
                    'FIRST_AC',
                    2,
                    '980',
                ],
            );

            // 3. Prune beyond MAX_RECENT_SEARCHES (5)
            expect(manager.query).toHaveBeenNthCalledWith(
                3,
                expect.stringContaining('DELETE FROM recent_searches'),
                [USER_ID, 5],
            );
        });

        it('should set returnDate to null when isRoundTrip is false even if returnDate is passed', async () => {
            await repository.recordSearchSafely({
                userId: USER_ID,
                originStationId: CAI_ID,
                destinationStationId: ASW_ID,
                departureDate: '2026-11-25',
                returnDate: '2026-11-28',
                isRoundTrip: false,
                coachClass: 'SECOND_AC',
                passengers: 0, // should fallback to 1
            });

            expect(manager.query).toHaveBeenNthCalledWith(
                2,
                expect.stringContaining('INSERT INTO recent_searches'),
                [
                    USER_ID,
                    CAI_ID,
                    ASW_ID,
                    '2026-11-25',
                    null,
                    false,
                    'SECOND_AC',
                    1,
                    '',
                ],
            );
        });

        it('should swallow database errors gracefully and not throw', async () => {
            dataSource.transaction.mockRejectedValue(new Error('DB lock timeout'));

            await expect(
                repository.recordSearchSafely({
                    userId: USER_ID,
                    originStationId: CAI_ID,
                    destinationStationId: ASW_ID,
                    departureDate: '2026-11-25',
                    isRoundTrip: false,
                    coachClass: 'FIRST_AC',
                    passengers: 1,
                }),
            ).resolves.toBeUndefined();
        });
    });

    describe('findByUserId', () => {
        const searchedAt = new Date('2026-11-20T10:00:00.000Z');

        const mockRecords = [
            // Future/active search
            {
                id: 'rec-1',
                originStation: {
                    id: CAI_ID,
                    code: 'CAI',
                    name_en: 'Cairo',
                    name_ar: 'القاهرة',
                    city_en: 'Cairo',
                    city_ar: 'القاهرة',
                },
                destinationStation: {
                    id: ASW_ID,
                    code: 'ASW',
                    name_en: 'Aswan',
                    name_ar: 'أسوان',
                    city_en: 'Aswan',
                    city_ar: 'أسوان',
                },
                departureDate: '2026-11-25',
                returnDate: '2026-11-28',
                isRoundTrip: true,
                coachClass: 'FIRST_AC',
                passengers: 2,
                trainNumber: '980',
                searchedAt,
            },
            // Stale search (departureDate < cairoDateStr '2026-11-20')
            {
                id: 'rec-2',
                originStation: {
                    id: ASW_ID,
                    code: 'ASW',
                    name_en: 'Aswan',
                    name_ar: 'أسوان',
                    city_en: 'Aswan',
                    city_ar: 'أسوان',
                },
                destinationStation: {
                    id: CAI_ID,
                    code: 'CAI',
                    name_en: 'Cairo',
                    name_ar: 'القاهرة',
                    city_en: 'Cairo',
                    city_ar: 'القاهرة',
                },
                departureDate: new Date('2026-11-18T00:00:00.000Z'),
                returnDate: new Date('2026-11-19T00:00:00.000Z'),
                isRoundTrip: true,
                coachClass: 'UNKNOWN_CLASS',
                passengers: 1,
                trainNumber: null,
                searchedAt,
            },
        ];

        it('should return empty array immediately when userId is empty', async () => {
            const result = await repository.findByUserId('', 'ar');

            expect(result).toEqual([]);
            expect(dataSource.getRepository).not.toHaveBeenCalled();
        });

        it('should return localized records in English and blank out dates for stale searches', async () => {
            recentSearchQb.getMany.mockResolvedValue(mockRecords);

            const result = await repository.findByUserId(USER_ID, 'en');

            expect(recentSearchQb.where).toHaveBeenCalledWith('rs.userId = :userId', { userId: USER_ID });
            expect(recentSearchQb.andWhere).toHaveBeenCalledWith('origin.is_active = true');
            expect(recentSearchQb.andWhere).toHaveBeenCalledWith('dest.is_active = true');
            expect(recentSearchQb.limit).toHaveBeenCalledWith(5);

            expect(result).toEqual([
                {
                    id: 'rec-1',
                    origin: { id: CAI_ID, code: 'CAI', name: 'Cairo', city: 'Cairo' },
                    destination: { id: ASW_ID, code: 'ASW', name: 'Aswan', city: 'Aswan' },
                    departure_date: '2026-11-25',
                    return_date: '2026-11-28',
                    is_round_trip: true,
                    coach_class: 'FIRST_AC',
                    coach_class_name: 'First Class AC',
                    passengers: 2,
                    train_number: '980',
                    searched_at: searchedAt.toISOString(),
                },
                {
                    id: 'rec-2',
                    origin: { id: ASW_ID, code: 'ASW', name: 'Aswan', city: 'Aswan' },
                    destination: { id: CAI_ID, code: 'CAI', name: 'Cairo', city: 'Cairo' },
                    departure_date: '', // cleared because 2026-11-18 < 2026-11-20
                    return_date: '',
                    is_round_trip: true,
                    coach_class: 'UNKNOWN_CLASS',
                    coach_class_name: 'UNKNOWN_CLASS', // fallback to code
                    passengers: 1,
                    train_number: '',
                    searched_at: searchedAt.toISOString(),
                },
            ]);
        });

        it('should return localized station and class names in Arabic', async () => {
            recentSearchQb.getMany.mockResolvedValue([mockRecords[0]]);

            const result = await repository.findByUserId(USER_ID, 'ar');

            expect(result[0].origin.name).toBe('القاهرة');
            expect(result[0].destination.name).toBe('أسوان');
            expect(result[0].coach_class_name).toBe('أولى مكيفة');
        });
    });
});