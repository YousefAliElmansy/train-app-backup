import { Test, TestingModule } from '@nestjs/testing';
import { RpcException } from '@nestjs/microservices';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ErrorCode, FieldErrorCode } from '@app/common';
import { GetStationsUseCase } from './get-stations.use-case';
import { Governorate } from '../entities/governorate.entity';
import { StationsCacheService, CachedGovernorateGroup } from '../stations.cache.service';

describe('GetStationsUseCase', () => {
    let useCase: GetStationsUseCase;
    let govRepo: { createQueryBuilder: jest.Mock };
    let stationsCache: jest.Mocked<StationsCacheService>;
    let qb: any;

    const mockCachedGroups: CachedGovernorateGroup[] = [
        {
            id: 'gov-cai',
            code: 'CAI',
            name_ar: 'القاهرة',
            name_en: 'Cairo',
            normalized_name_ar: 'القاهره',
            normalized_name_en: 'cairo',
            display_order: 1,
            stations: [
                {
                    id: 'st-rms',
                    code: 'CAI-RMS',
                    name_ar: 'محطة رمسيس',
                    name_en: 'Ramsis Station',
                    city_ar: 'القاهرة',
                    city_en: 'Cairo',
                    normalized_name_ar: 'محطه رمسيس',
                    normalized_name_en: 'ramsis station',
                    normalized_city_ar: 'القاهره',
                    normalized_city_en: 'cairo',
                    aliases: ['مصر', 'Central Station'],
                },
            ],
        },
        {
            id: 'gov-alx',
            code: 'ALX',
            name_ar: 'الإسكندرية',
            name_en: 'Alexandria',
            normalized_name_ar: 'الاسكندريه',
            normalized_name_en: 'alexandria',
            display_order: 2,
            stations: [
                {
                    id: 'st-sdg',
                    code: 'ALX-SDG',
                    name_ar: 'سيدي جابر',
                    name_en: 'Sidi Gaber Station',
                    city_ar: 'الإسكندرية',
                    city_en: 'Alexandria',
                    normalized_name_ar: 'سيدي جابر',
                    normalized_name_en: 'sidi gaber station',
                    normalized_city_ar: 'الاسكندريه',
                    normalized_city_en: 'alexandria',
                    aliases: ['Sidi Gaber'],
                },
                {
                    id: 'st-rml',
                    code: 'ALX-RML',
                    name_ar: 'محطة الرمل',
                    name_en: 'El Raml Station',
                    city_ar: 'الإسكندرية',
                    city_en: 'Alexandria',
                    normalized_name_ar: 'محطه الرمل',
                    normalized_name_en: 'el raml station',
                    normalized_city_ar: 'الاسكندريه',
                    normalized_city_en: 'alexandria',
                    aliases: [],
                },
            ],
        },
        {
            id: 'gov-empty',
            code: 'MTY',
            name_ar: 'محافظة فارغة',
            name_en: 'Empty Governorate',
            normalized_name_ar: 'محافظه فارغه',
            normalized_name_en: 'empty governorate',
            display_order: 3,
            stations: [],
        },
    ];

    beforeEach(async () => {
        qb = {
            leftJoinAndSelect: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            addOrderBy: jest.fn().mockReturnThis(),
            getMany: jest.fn().mockResolvedValue([]),
        };

        govRepo = {
            createQueryBuilder: jest.fn().mockReturnValue(qb),
        };

        const mockCache = {
            getAllGrouped: jest.fn().mockResolvedValue(null),
            setAllGrouped: jest.fn().mockResolvedValue(undefined),
        };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                GetStationsUseCase,
                { provide: getRepositoryToken(Governorate), useValue: govRepo },
                { provide: StationsCacheService, useValue: mockCache },
            ],
        }).compile();

        useCase = module.get(GetStationsUseCase);
        stationsCache = module.get(StationsCacheService);
    });

    afterEach(() => {
        jest.clearAllMocks();
    });

    const expectValidationError = async (fn: () => Promise<unknown>, field: string, code: FieldErrorCode) => {
        try {
            await fn();
            fail(`Expected RpcException for ${field} (${code})`);
        } catch (err: any) {
            expect(err).toBeInstanceOf(RpcException);
            const errorObj = err.getError();
            expect(errorObj.code).toBe(GrpcStatus.INVALID_ARGUMENT);
            const parsed = JSON.parse(errorObj.message);
            expect(parsed.code).toBe(ErrorCode.VALIDATION_FAILED);
            expect(parsed.details[0]).toEqual({ field, code });
        }
    };

    it('should throw FIELD_INVALID_CHOICE when language is unsupported', async () => {
        await expectValidationError(
            () => useCase.execute({ language: 'fr' } as any),
            'language',
            FieldErrorCode.FIELD_INVALID_CHOICE,
        );
        expect(stationsCache.getAllGrouped).not.toHaveBeenCalled();
    });

    it('should throw FIELD_TOO_LONG when query exceeds 100 characters', async () => {
        const longQuery = 'a'.repeat(101);
        await expectValidationError(
            () => useCase.execute({ query: longQuery, language: 'en' }),
            'query',
            FieldErrorCode.FIELD_TOO_LONG,
        );
        expect(stationsCache.getAllGrouped).not.toHaveBeenCalled();
    });

    it('should return cached stations localized in Arabic by default and skip empty governorates', async () => {
        stationsCache.getAllGrouped.mockResolvedValue(mockCachedGroups);

        const result = await useCase.execute({});

        expect(govRepo.createQueryBuilder).not.toHaveBeenCalled();
        expect(result.governorates).toHaveLength(2);
        expect(result.governorates[0]).toEqual({
            id: 'gov-cai',
            code: 'CAI',
            name: 'القاهرة',
            stations: [
                {
                    id: 'st-rms',
                    code: 'CAI-RMS',
                    name: 'محطة رمسيس',
                    city: 'القاهرة',
                },
            ],
        });
        expect(result.governorates[1].code).toBe('ALX');
        expect(result.governorates[1].stations).toHaveLength(2);
    });

    it('should load from database, populate cache, and localize in English on cache miss', async () => {
        stationsCache.getAllGrouped.mockResolvedValue(null);
        qb.getMany.mockResolvedValue([
            {
                id: 'gov-cai',
                code: 'CAI',
                name_ar: 'القاهرة',
                name_en: 'Cairo',
                normalized_name_ar: 'القاهره',
                normalized_name_en: 'cairo',
                display_order: 1,
                stations: [
                    {
                        id: 'st-rms',
                        code: 'CAI-RMS',
                        name_ar: 'محطة رمسيس',
                        name_en: 'Ramsis Station',
                        city_ar: 'القاهرة',
                        city_en: 'Cairo',
                        normalized_name_ar: 'محطه رمسيس',
                        normalized_name_en: 'ramsis station',
                        normalized_city_ar: 'القاهره',
                        normalized_city_en: 'cairo',
                        aliases: null,
                    },
                ],
            },
        ]);

        const result = await useCase.execute({ language: '  EN  ' });

        expect(qb.leftJoinAndSelect).toHaveBeenCalledWith(
            'gov.stations',
            'station',
            'station.is_active = :isActive',
            { isActive: true },
        );
        expect(qb.orderBy).toHaveBeenCalledWith('gov.display_order', 'ASC');
        expect(qb.addOrderBy).toHaveBeenCalledWith('station.name_en', 'ASC');
        expect(stationsCache.setAllGrouped).toHaveBeenCalledTimes(1);

        expect(result).toEqual({
            governorates: [
                {
                    id: 'gov-cai',
                    code: 'CAI',
                    name: 'Cairo',
                    stations: [
                        {
                            id: 'st-rms',
                            code: 'CAI-RMS',
                            name: 'Ramsis Station',
                            city: 'Cairo',
                        },
                    ],
                },
            ],
        });
    });

    it('should filter by Arabic station substring and normalize hamza/taa marbuta', async () => {
        stationsCache.getAllGrouped.mockResolvedValue(mockCachedGroups);

        const result = await useCase.execute({ query: 'رمسيس', language: 'ar' });

        expect(result.governorates).toHaveLength(1);
        expect(result.governorates[0].code).toBe('CAI');
        expect(result.governorates[0].stations.map((s) => s.code)).toEqual(['CAI-RMS']);
    });

    it('should filter by English word-start matching without matching mid-word substrings', async () => {
        stationsCache.getAllGrouped.mockResolvedValue(mockCachedGroups);

        // "gaber" matches second word of "sidi gaber station"
        const matchResult = await useCase.execute({ query: 'gaber', language: 'en' });
        expect(matchResult.governorates).toHaveLength(1);
        expect(matchResult.governorates[0].stations.map((s) => s.code)).toEqual(['ALX-SDG']);

        // "raml" matches second word of "el raml station" (which has no aliases)
        const ramlMatch = await useCase.execute({ query: 'raml', language: 'en' });
        expect(ramlMatch.governorates).toHaveLength(1);
        expect(ramlMatch.governorates[0].stations.map((s) => s.code)).toEqual(['ALX-RML']);

        // "aml" is mid-word in "raml" and should NOT match
        const nonMatchResult = await useCase.execute({ query: 'aml', language: 'en' });
        expect(nonMatchResult.governorates).toEqual([]);[]
    });

    it('should return all stations in a governorate when the governorate name itself matches', async () => {
        stationsCache.getAllGrouped.mockResolvedValue(mockCachedGroups);

        const result = await useCase.execute({ query: 'Alexandria', language: 'en' });

        expect(result.governorates).toHaveLength(1);
        expect(result.governorates[0].code).toBe('ALX');
        expect(result.governorates[0].stations.map((s) => s.code)).toEqual(['ALX-SDG', 'ALX-RML']);
    });

    it('should match stations via Arabic or English aliases', async () => {
        stationsCache.getAllGrouped.mockResolvedValue(mockCachedGroups);

        const byArabicAlias = await useCase.execute({ query: 'مصر', language: 'ar' });
        expect(byArabicAlias.governorates.map((g) => g.code)).toEqual(['CAI']);

        const byEnglishAlias = await useCase.execute({ query: 'central', language: 'en' });
        expect(byEnglishAlias.governorates.map((g) => g.code)).toEqual(['CAI']);
    });

    it('should return empty list immediately when query normalizes to empty string (e.g., punctuation only)', async () => {
        stationsCache.getAllGrouped.mockResolvedValue(mockCachedGroups);

        const result = await useCase.execute({ query: '!!!---', language: 'en' });

        expect(result).toEqual({ governorates: [] });
    });
});