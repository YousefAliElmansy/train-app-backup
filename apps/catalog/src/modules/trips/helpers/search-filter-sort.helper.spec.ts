import { SearchFilterSortHelper, ValidatedFilterParams } from './search-filter-sort.helper';

describe('SearchFilterSortHelper', () => {
    const defaultFilters: ValidatedFilterParams = {
        normalizedTrainTypes: new Set(),
        fromMinutes: null,
        toMinutes: null,
        maxPricePiasters: null,
        sortBy: 'departure_asc',
    };

    const sampleTrips = [
        {
            trip_id: 't-1',
            train_number: '980',
            train_type: 'VIP',
            departure_date: '2026-11-20',
            departure_time: '08:00',
            duration_minutes: 720,
            classes: [
                { class_code: 'FIRST_AC', price_piasters: 35000 },
                { class_code: 'SECOND_AC', price_piasters: 20000 },
            ],
        },
        {
            trip_id: 't-2',
            train_number: '2006',
            train_type: 'TALGO',
            departure_date: '2026-11-20',
            departure_time: '14:00',
            duration_minutes: 660,
            classes: [{ class_code: 'FIRST_AC', price_piasters: 45000 }],
        },
        {
            trip_id: 't-3',
            train_number: '900',
            train_type: 'SPANISH',
            departure_date: '2026-11-20',
            departure_time: '21:30',
            duration_minutes: 780,
            classes: [{ class_code: 'SECOND_AC', price_piasters: 15000 }],
        },
    ];

    describe('normalizeTrainNumber & toMinutes', () => {
        it('should trim whitespace and convert Eastern Arabic numerals to Western digits', () => {
            expect(SearchFilterSortHelper.normalizeTrainNumber('  ٩٨٠  ')).toBe('980');
            expect(SearchFilterSortHelper.normalizeTrainNumber('٢٠٠٦A')).toBe('2006A');
            expect(SearchFilterSortHelper.normalizeTrainNumber(undefined)).toBe('');
        });

        it('should convert HH:MM string to total minutes from midnight', () => {
            expect(SearchFilterSortHelper.toMinutes('00:00')).toBe(0);
            expect(SearchFilterSortHelper.toMinutes('08:30')).toBe(510);
            expect(SearchFilterSortHelper.toMinutes('23:59')).toBe(1439);
        });
    });

    describe('buildFilterOptions', () => {
        it('should extract unique localized train types and compute min/max representative prices', () => {
            const enOptions = SearchFilterSortHelper.buildFilterOptions(
                [...sampleTrips, { ...sampleTrips[0], trip_id: 't-dup', train_type: 'CUSTOM_TYPE', classes: [] }],
                'en',
            );

            expect(enOptions).toEqual({
                available_train_types: [
                    { code: 'VIP', name: 'VIP' },
                    { code: 'TALGO', name: 'Talgo' },
                    { code: 'SPANISH', name: 'Spanish AC' },
                    { code: 'CUSTOM_TYPE', name: 'CUSTOM_TYPE' },
                ],
                min_price_piasters: 15000,
                max_price_piasters: 45000,
            });

            const arOptions = SearchFilterSortHelper.buildFilterOptions([sampleTrips[1]], 'ar');
            expect(arOptions.available_train_types).toEqual([{ code: 'TALGO', name: 'تالجو' }]);
        });

        it('should return 0 min and max prices when no trips have priced classes', () => {
            const options = SearchFilterSortHelper.buildFilterOptions([], 'ar');
            expect(options).toEqual({
                available_train_types: [],
                min_price_piasters: 0,
                max_price_piasters: 0,
            });
        });
    });

    describe('applyFiltersAndSort', () => {
        it('should filter by train types, departure time window, and max price', () => {
            const result = SearchFilterSortHelper.applyFiltersAndSort(sampleTrips, {
                normalizedTrainTypes: new Set(['VIP', 'SPANISH']),
                fromMinutes: 480, // 08:00
                toMinutes: 900, // 15:00
                maxPricePiasters: 25000,
                sortBy: 'departure_asc',
            });

            expect(result.filteredOutAll).toBe(false);
            expect(result.trips.map((t) => t.trip_id)).toEqual(['t-1']);
        });

        it('should sort by duration_asc and price_asc with departure_time/train_number tie-breakers', () => {
            const byDuration = SearchFilterSortHelper.applyFiltersAndSort(sampleTrips, {
                ...defaultFilters,
                sortBy: 'duration_asc',
            });
            expect(byDuration.trips.map((t) => t.trip_id)).toEqual(['t-2', 't-1', 't-3']);

            const byPrice = SearchFilterSortHelper.applyFiltersAndSort(sampleTrips, {
                ...defaultFilters,
                sortBy: 'price_asc',
            });
            expect(byPrice.trips.map((t) => t.trip_id)).toEqual(['t-3', 't-1', 't-2']);

            // Tie-breaker: same departure_time -> sort by train_number ascending
            const tieTrips = [
                { ...sampleTrips[0], trip_id: 'b', departure_time: '10:00', train_number: '990' },
                { ...sampleTrips[0], trip_id: 'a', departure_time: '10:00', train_number: '910' },
            ];
            const byTie = SearchFilterSortHelper.applyFiltersAndSort(tieTrips, defaultFilters);
            expect(byTie.trips.map((t) => t.trip_id)).toEqual(['a', 'b']);
        });

        it('should set filteredOutAll = true when trips exist but active filters exclude all of them', () => {
            const result = SearchFilterSortHelper.applyFiltersAndSort(sampleTrips, {
                ...defaultFilters,
                maxPricePiasters: 5000,
            });

            expect(result.trips).toEqual([]);
            expect(result.filteredOutAll).toBe(true);
        });
    });

    describe('filterSortAndResolve', () => {
        it('should return trips with empty reason code when matches exist', () => {
            const result = SearchFilterSortHelper.filterSortAndResolve(sampleTrips, defaultFilters, '', 'en');

            expect(result.trips).toHaveLength(3);
            expect(result.empty_reason_code).toBe('');
            expect(result.empty_message).toBe('');
        });

        it('should return TRAIN_NOT_ON_ROUTE_OR_DATE when specific train number is not in openTrips', () => {
            const resultEn = SearchFilterSortHelper.filterSortAndResolve(sampleTrips, defaultFilters, '999', 'en');
            expect(resultEn.trips).toEqual([]);
            expect(resultEn.empty_reason_code).toBe('TRAIN_NOT_ON_ROUTE_OR_DATE');
            expect(resultEn.empty_message).toBe('Train 999 does not run on this route/date.');

            const resultAr = SearchFilterSortHelper.filterSortAndResolve(sampleTrips, defaultFilters, '999', 'ar');
            expect(resultAr.empty_message).toContain('999');
        });

        it('should return NO_TRAINS_MATCH_FILTERS when filters exclude all matching trips', () => {
            const result = SearchFilterSortHelper.filterSortAndResolve(
                sampleTrips,
                { ...defaultFilters, normalizedTrainTypes: new Set(['SLEEPING']) },
                '',
                'ar',
            );

            expect(result.empty_reason_code).toBe('NO_TRAINS_MATCH_FILTERS');
            expect(result.empty_message).toBe('لا توجد قطارات تطابق الفلاتر المحددة.');
        });

        it('should return NO_TRAINS_ON_DATE when openTrips is initially empty', () => {
            const result = SearchFilterSortHelper.filterSortAndResolve([], defaultFilters, '', 'en');

            expect(result.empty_reason_code).toBe('NO_TRAINS_ON_DATE');
            expect(result.empty_message).toBe('Sorry, no trains available on the selected date.');
        });
    });

    describe('filterReturnAndResolve', () => {
        it('should keep only return trips departing strictly after outbound arrival date/time', () => {
            const returnTrips = [
                { ...sampleTrips[0], trip_id: 'ret-early', departure_date: '2026-11-20', departure_time: '13:30' },
                { ...sampleTrips[1], trip_id: 'ret-exact', departure_date: '2026-11-20', departure_time: '14:00' },
                { ...sampleTrips[2], trip_id: 'ret-later', departure_date: '2026-11-20', departure_time: '16:00' },
                { ...sampleTrips[0], trip_id: 'ret-next-day', departure_date: '2026-11-21', departure_time: '06:00' },
            ];

            // Outbound arrives on 2026-11-20 at 14:00 (840 mins)
            const result = SearchFilterSortHelper.filterReturnAndResolve(
                returnTrips,
                defaultFilters,
                '2026-11-20',
                840,
                'en',
            );

            expect(result.trips.map((t) => t.trip_id)).toEqual(['ret-next-day', 'ret-later']);
            expect(result.empty_reason_code).toBe('');
        });

        it('should return NO_RETURN_AFTER_OUTBOUND when openTrips exist on date but all depart at or before outbound arrival', () => {
            const returnTrips = [
                { ...sampleTrips[0], trip_id: 'ret-early', departure_date: '2026-11-20', departure_time: '10:00' },
            ];

            const resultEn = SearchFilterSortHelper.filterReturnAndResolve(
                returnTrips,
                defaultFilters,
                '2026-11-20',
                1200, // 20:00 arrival
                'en',
            );
            expect(resultEn.empty_reason_code).toBe('NO_RETURN_AFTER_OUTBOUND');
            expect(resultEn.empty_message).toContain('No return trains depart after your outbound trip arrives');

            const resultAr = SearchFilterSortHelper.filterReturnAndResolve(
                returnTrips,
                defaultFilters,
                '2026-11-20',
                1200,
                'ar',
            );
            expect(resultAr.empty_reason_code).toBe('NO_RETURN_AFTER_OUTBOUND');
            expect(resultAr.empty_message).toContain('لا توجد قطارات عودة');
        });
    });
});