import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { status } from '@grpc/grpc-js';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ErrorCode, FieldErrorCode } from '@app/common';
import { Governorate } from '../entities/governorate.entity';
import { StationsCacheService, CachedGovernorateGroup, } from '../stations.cache.service';
import { GetStationsDto, GetStationsResponseDto, GovernorateGroupDto, } from '../dtos/get-stations.dto';
import { normalizeArabic, normalizeEnglish, } from '../../../common/utils/text-normalizer';

@Injectable()
export class GetStationsUseCase {
    private readonly MAX_QUERY_LENGTH = 100;

    constructor(
        @InjectRepository(Governorate)
        private readonly govRepo: Repository<Governorate>,
        private readonly stationsCache: StationsCacheService,
    ) { }

    private failValidation(field: string, fieldCode: FieldErrorCode): never {
        throw new RpcException({
            code: status.INVALID_ARGUMENT,
            message: JSON.stringify({
                code: ErrorCode.VALIDATION_FAILED,
                details: [{ field, code: fieldCode }],
            }),
        });
    }

    async execute(dto: GetStationsDto): Promise<GetStationsResponseDto> {
        const lang = (dto.language || 'ar').toLowerCase().trim();
        if (lang !== 'ar' && lang !== 'en') {
            this.failValidation('language', FieldErrorCode.FIELD_INVALID_CHOICE);
        }

        const rawQuery = dto.query?.trim() ?? '';
        if (rawQuery.length > this.MAX_QUERY_LENGTH) {
            this.failValidation('query', FieldErrorCode.FIELD_TOO_LONG);
        }

        let grouped = await this.stationsCache.getAllGrouped();
        if (!grouped) {
            grouped = await this.loadFromDatabase();
            await this.stationsCache.setAllGrouped(grouped);
        }

        const governorates = this.filterAndLocalize(grouped, rawQuery, lang);

        return { governorates };
    }

    private async loadFromDatabase(): Promise<CachedGovernorateGroup[]> {
        const rows = await this.govRepo
            .createQueryBuilder('gov')
            .leftJoinAndSelect(
                'gov.stations',
                'station',
                'station.is_active = :isActive',
                { isActive: true },
            )
            .orderBy('gov.display_order', 'ASC')
            .addOrderBy('station.name_en', 'ASC')
            .getMany();

        return rows.map((gov) => ({
            id: gov.id,
            code: gov.code,
            name_ar: gov.name_ar,
            name_en: gov.name_en,
            normalized_name_ar: gov.normalized_name_ar,
            normalized_name_en: gov.normalized_name_en,
            display_order: gov.display_order,
            stations: (gov.stations ?? []).map((st) => ({
                id: st.id,
                code: st.code,
                name_ar: st.name_ar,
                name_en: st.name_en,
                city_ar: st.city_ar,
                city_en: st.city_en,
                normalized_name_ar: st.normalized_name_ar,
                normalized_name_en: st.normalized_name_en,
                normalized_city_ar: st.normalized_city_ar,
                normalized_city_en: st.normalized_city_en,
                aliases: st.aliases ?? [],
            })),
        }));
    }

    private filterAndLocalize(
        groups: CachedGovernorateGroup[],
        rawQuery: string,
        lang: 'ar' | 'en',
    ): GovernorateGroupDto[] {
        const hasQuery = rawQuery.length > 0;
        const normAr = hasQuery ? normalizeArabic(rawQuery) : '';
        const normEn = hasQuery ? normalizeEnglish(rawQuery) : '';

        if (hasQuery && !normAr && !normEn) {
            return [];
        }

        const result: GovernorateGroupDto[] = [];

        for (const gov of groups) {
            if (!gov.stations.length) continue;

            const govMatches =
                hasQuery &&
                (this.matchesArabic(gov.normalized_name_ar, normAr) ||
                    this.matchesEnglishWordStart(gov.normalized_name_en, normEn));

            const matchedStations = gov.stations.filter((st) => {
                if (!hasQuery || govMatches) return true;

                if (
                    this.matchesArabic(st.normalized_name_ar, normAr) ||
                    this.matchesArabic(st.normalized_city_ar, normAr)
                ) {
                    return true;
                }

                if (
                    this.matchesEnglishWordStart(st.normalized_name_en, normEn) ||
                    this.matchesEnglishWordStart(st.normalized_city_en, normEn)
                ) {
                    return true;
                }

                return st.aliases.some((alias) => {
                    const aliasAr = normalizeArabic(alias);
                    const aliasEn = normalizeEnglish(alias);
                    return (
                        this.matchesArabic(aliasAr, normAr) ||
                        this.matchesEnglishWordStart(aliasEn, normEn)
                    );
                });
            });

            if (matchedStations.length > 0) {
                result.push({
                    id: gov.id,
                    code: gov.code,
                    name: lang === 'ar' ? gov.name_ar : gov.name_en,
                    stations: matchedStations.map((st) => ({
                        id: st.id,
                        code: st.code,
                        name: lang === 'ar' ? st.name_ar : st.name_en,
                        city: lang === 'ar' ? st.city_ar : st.city_en,
                    })),
                });
            }
        }

        return result;
    }

    private matchesArabic(target: string, query: string): boolean {
        if (!query || !target) return false;
        return target.includes(query);
    }

    private matchesEnglishWordStart(target: string, query: string): boolean {
        if (!query || !target) return false;
        if (target.startsWith(query)) return true;
        const words = target.split(' ');
        return words.some((word) => word.startsWith(query));
    }
}