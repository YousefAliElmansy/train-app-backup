export interface ValidatedFilterParams {
    normalizedTrainTypes: Set<string>;
    fromMinutes: number | null;
    toMinutes: number | null;
    maxPricePiasters: number | null;
    sortBy: 'departure_asc' | 'duration_asc' | 'price_asc';
}

const TRAIN_TYPE_LABELS: Record<string, { en: string; ar: string }> = {
    TALGO: { en: 'Talgo', ar: 'تالجو' },
    VIP: { en: 'VIP', ar: 'VIP مكيف' },
    SPANISH: { en: 'Spanish AC', ar: 'إسباني مكيف' },
    RUSSIAN_AC: { en: 'Russian AC', ar: 'روسي مكيف' },
    RUSSIAN_ORDINARY: { en: 'Ordinary', ar: 'روسي عادي' },
    SLEEPING: { en: 'Sleeping Train', ar: 'قطار نوم' },
};

export class SearchFilterSortHelper {
    static normalizeTrainNumber(trainNumber?: string): string {
        return (trainNumber || '')
            .trim()
            .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    }

    static toMinutes(hhmm: string): number {
        const [h, m] = hhmm.split(':').map(Number);
        return h * 60 + m;
    }

    private static getRepresentativeFare(trip: any): number {
        if (!Array.isArray(trip.classes) || trip.classes.length === 0) return 0;
        return Math.min(...trip.classes.map((c: any) => Number(c.price_piasters) || 0));
    }

    static buildFilterOptions(trips: any[], lang: 'ar' | 'en') {
        const typeMap = new Map<string, { code: string; name: string }>();
        let minPrice = Infinity;
        let maxPrice = 0;

        for (const trip of trips) {
            if (!typeMap.has(trip.train_type)) {
                const label = TRAIN_TYPE_LABELS[trip.train_type];
                typeMap.set(trip.train_type, {
                    code: trip.train_type,
                    name: label ? (lang === 'en' ? label.en : label.ar) : trip.train_type,
                });
            }
            const fare = this.getRepresentativeFare(trip);
            if (fare > 0) {
                if (fare < minPrice) minPrice = fare;
                if (fare > maxPrice) maxPrice = fare;
            }
        }

        return {
            available_train_types: Array.from(typeMap.values()),
            min_price_piasters: minPrice === Infinity ? 0 : minPrice,
            max_price_piasters: maxPrice,
        };
    }

    static applyFiltersAndSort(trips: any[], filters: ValidatedFilterParams) {
        const hasAnyFilter =
            filters.normalizedTrainTypes.size > 0 ||
            filters.fromMinutes !== null ||
            filters.toMinutes !== null ||
            filters.maxPricePiasters !== null;

        const filtered = trips.filter((trip) => {
            if (filters.normalizedTrainTypes.size > 0 && !filters.normalizedTrainTypes.has(trip.train_type)) return false;
            const depMins = this.toMinutes(trip.departure_time);
            if (filters.fromMinutes !== null && depMins < filters.fromMinutes) return false;
            if (filters.toMinutes !== null && depMins > filters.toMinutes) return false;
            if (filters.maxPricePiasters !== null && this.getRepresentativeFare(trip) > filters.maxPricePiasters) return false;
            return true;
        });

        const sorted = [...filtered].sort((a, b) => {
            if (filters.sortBy === 'duration_asc' && a.duration_minutes !== b.duration_minutes) {
                return a.duration_minutes - b.duration_minutes;
            }
            if (filters.sortBy === 'price_asc') {
                const diff = this.getRepresentativeFare(a) - this.getRepresentativeFare(b);
                if (diff !== 0) return diff;
            }
            return a.departure_time !== b.departure_time
                ? a.departure_time.localeCompare(b.departure_time)
                : String(a.train_number).localeCompare(String(b.train_number));
        });

        return { trips: sorted, filteredOutAll: trips.length > 0 && sorted.length === 0 && hasAnyFilter };
    }

    static filterSortAndResolve(openTrips: any[], filters: ValidatedFilterParams, trainNum: string, lang: 'ar' | 'en') {
        const baseList = trainNum ? openTrips.filter((t) => t.train_number === trainNum) : openTrips;
        const filterOptions = this.buildFilterOptions(baseList, lang);
        const { trips, filteredOutAll } = this.applyFiltersAndSort(baseList, filters);

        const empty = this.resolveEmpty(trips.length > 0, filteredOutAll, Boolean(trainNum && openTrips.length > 0), false, trainNum, lang);
        return { trips, ...empty, filter_options: filterOptions };
    }

    static filterReturnAndResolve(openTrips: any[], filters: ValidatedFilterParams, arrDate: string, arrMins: number, lang: 'ar' | 'en') {
        const afterArrival = openTrips.filter((t) =>
            t.departure_date > arrDate || (t.departure_date === arrDate && this.toMinutes(t.departure_time) > arrMins),
        );
        const filterOptions = this.buildFilterOptions(afterArrival, lang);
        const { trips, filteredOutAll } = this.applyFiltersAndSort(afterArrival, filters);

        const empty = this.resolveEmpty(trips.length > 0, filteredOutAll, false, openTrips.length > 0, '', lang);
        return { trips, ...empty, filter_options: filterOptions };
    }

    private static resolveEmpty(hasTrips: boolean, filteredOutAll: boolean, wrongTrain: boolean, noReturnAfterOutbound: boolean, trainNum: string, lang: 'ar' | 'en') {
        if (hasTrips) return { empty_reason_code: '', empty_message: '' };
        if (filteredOutAll) {
            return { empty_reason_code: 'NO_TRAINS_MATCH_FILTERS', empty_message: lang === 'en' ? 'No trains match your filters.' : 'لا توجد قطارات تطابق الفلاتر المحددة.' };
        }
        if (wrongTrain) {
            return { empty_reason_code: 'TRAIN_NOT_ON_ROUTE_OR_DATE', empty_message: lang === 'en' ? `Train ${trainNum} does not run on this route/date.` : `القطار ${trainNum} لا يعمل على هذا المسار في هذا التاريخ.` };
        }
        if (noReturnAfterOutbound) {
            return {
                empty_reason_code: 'NO_RETURN_AFTER_OUTBOUND',
                empty_message: lang === 'en'
                    ? 'No return trains depart after your outbound trip arrives. Choose a later return date or an earlier outbound train.'
                    : 'لا توجد قطارات عودة تغادر بعد وصول رحلة الذهاب. اختر تاريخ عودة لاحقاً أو قطار ذهاب أبكر.',
            };
        }
        return { empty_reason_code: 'NO_TRAINS_ON_DATE', empty_message: lang === 'en' ? 'Sorry, no trains available on the selected date.' : 'عفوا، لا يوجد مواعيد متاحة في التاريخ المختار.' };
    }
}