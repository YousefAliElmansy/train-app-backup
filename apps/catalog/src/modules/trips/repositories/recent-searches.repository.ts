import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { CacheService } from 'libs/cache/src';
import { RecentSearch } from '../entities/recent-search.entity';
import { CoachClass } from '../entities/coach-class.entity';
import { CairoTimeHelper } from '../helpers/cairo-time.helper';

export interface RecordRecentSearchParams {
    userId: string;
    originStationId: string;
    destinationStationId: string;
    departureDate: string;
    returnDate?: string | null;
    isRoundTrip: boolean;
    coachClass: string;
    passengers: number;
    trainNumber?: string;
}

@Injectable()
export class RecentSearchesRepository {
    private readonly logger = new Logger(RecentSearchesRepository.name);
    private readonly MAX_RECENT_SEARCHES = 5;
    private readonly DEDUP_TTL_MS = 180_000;

    constructor(
        private readonly dataSource: DataSource,
        private readonly cacheService: CacheService,
    ) { }

    async recordSearchSafely(params: RecordRecentSearchParams): Promise<void> {
        if (!params.userId) return;

        try {
            const normalizedTrainNum = (params.trainNumber || '').trim();
            const normalizedClass = params.coachClass.trim().toUpperCase();
            const returnDateVal =
                params.isRoundTrip && params.returnDate ? params.returnDate : null;

            const dedupKey = `recent:dedup:${params.userId}:${params.originStationId}:${params.destinationStationId}:${params.departureDate}:${returnDateVal || 'OW'}:${normalizedClass}:${normalizedTrainNum}`;
            const shouldRecord = await this.cacheService
                .acquireLock(dedupKey, '1', this.DEDUP_TTL_MS)
                .catch(() => true);

            if (!shouldRecord) {
                return;
            }

            await this.dataSource.transaction(async (manager) => {
                await manager.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
                    params.userId,
                ]);

                await manager.query(
                    `
          INSERT INTO recent_searches (
            user_id,
            origin_station_id,
            destination_station_id,
            departure_date,
            return_date,
            is_round_trip,
            coach_class,
            passengers,
            train_number,
            searched_at
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
          ON CONFLICT ON CONSTRAINT "UQ_recent_searches_user_dedup"
          DO UPDATE SET
            departure_date = EXCLUDED.departure_date,
            return_date = EXCLUDED.return_date,
            passengers = EXCLUDED.passengers,
            searched_at = NOW()
          `,
                    [
                        params.userId,
                        params.originStationId,
                        params.destinationStationId,
                        params.departureDate,
                        returnDateVal,
                        params.isRoundTrip,
                        normalizedClass,
                        params.passengers || 1,
                        normalizedTrainNum,
                    ],
                );

                await manager.query(
                    `
          DELETE FROM recent_searches
          WHERE user_id = $1
            AND id NOT IN (
              SELECT id FROM recent_searches
              WHERE user_id = $1
              ORDER BY searched_at DESC
              LIMIT $2
            )
          `,
                    [params.userId, this.MAX_RECENT_SEARCHES],
                );
            });
        } catch (err) {
            this.logger.warn(
                `Failed to record recent search for user ${params.userId}: ${(err as Error).message}`,
            );
        }
    }

    async findByUserId(userId: string, lang: 'ar' | 'en') {
        if (!userId) return [];

        const { cairoDateStr } = CairoTimeHelper.getNowInfo();

        const [records, coachClasses] = await Promise.all([
            this.dataSource
                .getRepository(RecentSearch)
                .createQueryBuilder('rs')
                .innerJoinAndSelect('rs.originStation', 'origin')
                .innerJoinAndSelect('rs.destinationStation', 'dest')
                .where('rs.userId = :userId', { userId })
                .andWhere('origin.is_active = true')
                .andWhere('dest.is_active = true')
                .orderBy('rs.searchedAt', 'DESC')
                .limit(this.MAX_RECENT_SEARCHES)
                .getMany(),
            this.dataSource.getRepository(CoachClass).find(),
        ]);

        const classMap = new Map(coachClasses.map((c) => [c.code, c]));

        return records.map((item) => {
            const depDateStr =
                typeof item.departureDate === 'string'
                    ? item.departureDate.slice(0, 10)
                    : new Date(item.departureDate).toISOString().slice(0, 10);

            const retDateStr = item.returnDate
                ? typeof item.returnDate === 'string'
                    ? item.returnDate.slice(0, 10)
                    : new Date(item.returnDate).toISOString().slice(0, 10)
                : '';

            const isStale = depDateStr < cairoDateStr;
            const cls = classMap.get(item.coachClass);

            return {
                id: item.id,
                origin: {
                    id: item.originStation.id,
                    code: item.originStation.code,
                    name:
                        lang === 'en'
                            ? item.originStation.name_en
                            : item.originStation.name_ar,
                    city:
                        lang === 'en'
                            ? item.originStation.city_en
                            : item.originStation.city_ar,
                },
                destination: {
                    id: item.destinationStation.id,
                    code: item.destinationStation.code,
                    name:
                        lang === 'en'
                            ? item.destinationStation.name_en
                            : item.destinationStation.name_ar,
                    city:
                        lang === 'en'
                            ? item.destinationStation.city_en
                            : item.destinationStation.city_ar,
                },
                departure_date: isStale ? '' : depDateStr,
                return_date: isStale ? '' : retDateStr,
                is_round_trip: item.isRoundTrip,
                coach_class: item.coachClass,
                coach_class_name: cls
                    ? lang === 'en'
                        ? cls.nameEn
                        : cls.nameAr
                    : item.coachClass,
                passengers: item.passengers,
                train_number: item.trainNumber || '',
                searched_at: item.searchedAt.toISOString(),
            };
        });
    }
}