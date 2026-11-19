import { TripSearchMapper } from './trip-search.mapper';
import { SeatAvailabilitySeam } from '../seams/seat-availability.seam';

describe('TripSearchMapper', () => {
    const CAI_ID = '11111111-1111-4111-8111-111111111111';
    const AST_ID = '22222222-2222-4222-8222-222222222222';
    const ASW_ID = '33333333-3333-4333-8333-333333333333';

    const originStation: any = {
        id: CAI_ID,
        code: 'CAI',
        name_en: 'Cairo',
        name_ar: 'القاهرة',
        city_en: 'Cairo',
        city_ar: 'القاهرة',
    };

    const destStation: any = {
        id: ASW_ID,
        code: 'ASW',
        name_en: 'Aswan',
        name_ar: 'أسوان',
        city_en: 'Aswan',
        city_ar: 'أسوان',
    };

    const buildSampleTrip = (overrides: Record<string, any> = {}): any => ({
        id: 'trip-980',
        scheduleId: 'sched-980',
        serviceDate: '2026-11-20',
        status: 'SCHEDULED',
        delayMinutes: 0,
        train: {
            trainNumber: '980',
            trainType: 'VIP',
            nameEn: 'VIP Express',
            nameAr: 'VIP مكيف',
            coaches: [
                { coachClassId: 'cls-1', seatCount: 30 },
                { coachClassId: 'cls-1', seatCount: 18 },
                { coachClassId: 'cls-2', seatCount: 60 },
            ],
        },
        schedule: {
            stops: [
                { stationId: ASW_ID, stopOrder: 3, dayOffset: 1, arrivalTime: '08:30:00', departureTime: null },
                { stationId: CAI_ID, stopOrder: 1, dayOffset: 0, arrivalTime: null, departureTime: '20:00:00' },
                { stationId: AST_ID, stopOrder: 2, dayOffset: 1, arrivalTime: '01:15:00', departureTime: '01:25:00' },
            ],
        },
        fares: [
            {
                coachClassId: 'cls-2',
                pricePiasters: 20000,
                coachClass: { code: 'SECOND_AC', nameEn: 'Second AC', nameAr: 'ثانية مكيفة', displayOrder: 2 },
            },
            {
                coachClassId: 'cls-1',
                pricePiasters: 35000,
                coachClass: { code: 'FIRST_AC', nameEn: 'First AC', nameAr: 'أولى مكيفة', displayOrder: 1 },
            },
        ],
        ...overrides,
    });

    describe('buildBaseTripRecord', () => {
        it('should map a valid trip record in English, sum coach capacities, sort classes, and update stripStats', () => {
            const stripStats = new Map([
                ['2026-11-20', { hasTrips: false, minPricePiasters: 0 }],
            ]);

            const result = TripSearchMapper.buildBaseTripRecord(
                buildSampleTrip(),
                originStation,
                destStation,
                '2026-11-20',
                undefined,
                'en',
                '2026-11-19',
                600,
                stripStats,
            );

            expect(stripStats.get('2026-11-20')).toEqual({
                hasTrips: true,
                minPricePiasters: 20000,
            });

            expect(result).toEqual({
                trip_id: 'trip-980',
                schedule_id: 'sched-980',
                train_number: '980',
                train_type: 'VIP',
                train_name: 'VIP Express',
                service_date: '2026-11-20',
                departure_date: '2026-11-20',
                arrival_date: '2026-11-21',
                origin: { id: CAI_ID, code: 'CAI', name: 'Cairo', city: 'Cairo' },
                destination: { id: ASW_ID, code: 'ASW', name: 'Aswan', city: 'Aswan' },
                departure_time: '20:00',
                arrival_time: '08:30',
                arrival_day_offset: 1,
                duration_minutes: 750, // 1440 + (510 - 1200)
                intermediate_stops_count: 1, // Assiut
                status: 'SCHEDULED',
                delay_minutes: 0,
                base_classes: [
                    {
                        class_id: 'cls-1',
                        class_code: 'FIRST_AC',
                        class_name: 'First AC',
                        price_piasters: 35000,
                        total_seats: 48, // 30 + 18
                    },
                    {
                        class_id: 'cls-2',
                        class_code: 'SECOND_AC',
                        class_name: 'Second AC',
                        price_piasters: 20000,
                        total_seats: 60,
                    },
                ],
            });
        });

        it('should exclude trip within 15-minute sales cutoff today unless delay pushes effective departure outside cutoff', () => {
            const stripStats = new Map([
                ['2026-11-20', { hasTrips: false, minPricePiasters: 0 }],
            ]);

            // Departure 20:00 (1200 mins), now is 1190 (10 mins left <= 15 cutoff) -> excluded
            const excluded = TripSearchMapper.buildBaseTripRecord(
                buildSampleTrip({ delayMinutes: 0 }),
                originStation,
                destStation,
                '2026-11-20',
                undefined,
                'ar',
                '2026-11-20',
                1190,
                stripStats,
            );
            expect(excluded).toBeNull();
            expect(stripStats.get('2026-11-20')?.hasTrips).toBe(false);

            // With +20 mins delay -> effective departure 1220 - 15 = 1205 > 1190 -> included
            const included = TripSearchMapper.buildBaseTripRecord(
                buildSampleTrip({ delayMinutes: 20 }),
                originStation,
                destStation,
                '2026-11-20',
                undefined,
                'ar',
                '2026-11-20',
                1190,
                stripStats,
            );
            expect(included).not.toBeNull();
            expect(included?.train_name).toBe('VIP مكيف');
            expect(stripStats.get('2026-11-20')?.hasTrips).toBe(true);
        });

        it('should filter by coachClass and return null if trip has no matching class', () => {
            const stripStats = new Map([
                ['2026-11-20', { hasTrips: false, minPricePiasters: 0 }],
            ]);

            const noMatch = TripSearchMapper.buildBaseTripRecord(
                buildSampleTrip(),
                originStation,
                destStation,
                '2026-11-20',
                'SLEEPER',
                'en',
                '2026-11-19',
                600,
                stripStats,
            );
            expect(noMatch).toBeNull();

            const matched = TripSearchMapper.buildBaseTripRecord(
                buildSampleTrip(),
                originStation,
                destStation,
                '2026-11-20',
                'first_ac',
                'en',
                '2026-11-19',
                600,
                stripStats,
            );
            expect(matched?.base_classes).toHaveLength(1);
            expect(matched?.base_classes[0].class_code).toBe('FIRST_AC');
        });

        it('should update stripStats for adjacent strip date but return null when boardingDate !== targetDate', () => {
            const stripStats = new Map([
                ['2026-11-20', { hasTrips: false, minPricePiasters: 0 }],
                ['2026-11-21', { hasTrips: false, minPricePiasters: 0 }],
            ]);

            const result = TripSearchMapper.buildBaseTripRecord(
                buildSampleTrip({ serviceDate: '2026-11-21' }),
                originStation,
                destStation,
                '2026-11-20',
                undefined,
                'en',
                '2026-11-19',
                600,
                stripStats,
            );

            expect(result).toBeNull();
            expect(stripStats.get('2026-11-21')).toEqual({
                hasTrips: true,
                minPricePiasters: 20000,
            });
        });

        it('should return null when origin/destination stops are missing or boardingDate is before cairoDateStr', () => {
            const stripStats = new Map([
                ['2026-11-18', { hasTrips: false, minPricePiasters: 0 }],
            ]);

            const pastTrip = TripSearchMapper.buildBaseTripRecord(
                buildSampleTrip({ serviceDate: '2026-11-18' }),
                originStation,
                destStation,
                '2026-11-18',
                undefined,
                'en',
                '2026-11-19',
                600,
                stripStats,
            );
            expect(pastTrip).toBeNull();
        });
    });

    describe('mergeAvailability', () => {
        it('should filter out trips past today sales cutoff and merge seat availability per class', async () => {
            const seatSeam = {
                getAvailableSeats: jest.fn(),
            } as unknown as jest.Mocked<SeatAvailabilitySeam>;

            seatSeam.getAvailableSeats
                .mockResolvedValueOnce(1) // cls-1: 1 seat left -> not enough for 2 passengers, not sold out
                .mockResolvedValueOnce(0); // cls-2: 0 seats left -> sold out

            const rawTrips = [
                {
                    trip_id: 'expired-today',
                    departure_date: '2026-11-20',
                    departure_time: '10:00', // 600 mins; now = 590 -> within 15m cutoff
                    delay_minutes: 0,
                    base_classes: [{ class_id: 'cls-1', total_seats: 10 }],
                },
                {
                    trip_id: 'valid-trip',
                    departure_date: '2026-11-20',
                    departure_time: '12:00', // 720 mins > 590 + 15
                    delay_minutes: 0,
                    base_classes: [
                        { class_id: 'cls-1', class_code: 'FIRST_AC', total_seats: 10 },
                        { class_id: 'cls-2', class_code: 'SECOND_AC', total_seats: 20 },
                    ],
                },
            ];

            const result = await TripSearchMapper.mergeAvailability(
                rawTrips,
                CAI_ID,
                ASW_ID,
                2,
                seatSeam,
                '2026-11-20',
                590,
            );

            expect(result).toHaveLength(1);
            expect(result[0]).toEqual({
                trip_id: 'valid-trip',
                departure_date: '2026-11-20',
                departure_time: '12:00',
                delay_minutes: 0,
                is_sold_out: false,
                classes: [
                    {
                        class_id: 'cls-1',
                        class_code: 'FIRST_AC',
                        total_seats: 10,
                        available_seats: 1,
                        is_available: false,
                        is_sold_out: false,
                    },
                    {
                        class_id: 'cls-2',
                        class_code: 'SECOND_AC',
                        total_seats: 20,
                        available_seats: 0,
                        is_available: false,
                        is_sold_out: true,
                    },
                ],
            });
        });

        it('should mark trip as is_sold_out = true when all classes have 0 available seats', async () => {
            const seatSeam = {
                getAvailableSeats: jest.fn().mockResolvedValue(0),
            } as unknown as jest.Mocked<SeatAvailabilitySeam>;

            const result = await TripSearchMapper.mergeAvailability(
                [
                    {
                        trip_id: 'full-trip',
                        departure_date: '2026-11-21',
                        departure_time: '08:00',
                        delay_minutes: 0,
                        base_classes: [{ class_id: 'cls-1', total_seats: 10 }],
                    },
                ],
                CAI_ID,
                ASW_ID,
                1,
                seatSeam,
                '2026-11-20',
                600,
            );

            expect(result[0].is_sold_out).toBe(true);
            expect(result[0].classes[0].is_sold_out).toBe(true);
            expect(result[0].classes[0].is_available).toBe(false);
        });
    });

    describe('buildBaseDayPayload', () => {
        it('should build date_strip respecting minSelectableDate and maxDateStr alongside raw_trips', () => {
            const stripDates = ['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21'];
            const candidates = [
                buildSampleTrip({ id: 't-19', serviceDate: '2026-11-19' }),
                buildSampleTrip({ id: 't-20', serviceDate: '2026-11-20' }),
            ];

            const payload = TripSearchMapper.buildBaseDayPayload(
                candidates,
                originStation,
                destStation,
                '2026-11-20',
                undefined,
                'en',
                '2026-11-19',
                500, // 08:20 AM, so 20:00 train on 2026-11-19 is still valid
                '2026-11-20', // maxDateStr
                stripDates,
                '2026-11-20', // minSelectableDate (e.g., outbound boarding date)
            );

            expect(payload.raw_trips).toHaveLength(1);
            expect(payload.raw_trips[0]!.trip_id).toBe('t-20');

            expect(payload.date_strip).toEqual([
                {
                    date: '2026-11-18',
                    is_selected: false,
                    is_selectable: false,
                    min_price_piasters: 0,
                    has_trips: false,
                },
                {
                    date: '2026-11-19',
                    is_selected: false,
                    is_selectable: false, // masked because < minSelectableDate ('2026-11-20')
                    min_price_piasters: 0,
                    has_trips: false,
                },
                {
                    date: '2026-11-20',
                    is_selected: true,
                    is_selectable: true,
                    min_price_piasters: 20000,
                    has_trips: true,
                },
                {
                    date: '2026-11-21',
                    is_selected: false,
                    is_selectable: false, // > maxDateStr
                    min_price_piasters: 0,
                    has_trips: false,
                },
            ]);
        });
    });

    describe('mapTripDetails', () => {
        it('should map full trip details with selected stops flags, coach fares, and numerically sorted seats', () => {
            const trip = buildSampleTrip();
            const stopsList = [
                {
                    stationId: CAI_ID,
                    stopOrder: 1,
                    arrivalTime: null,
                    departureTime: '20:00:00',
                    dayOffset: 0,
                    station: originStation,
                },
                {
                    stationId: ASW_ID,
                    stopOrder: 2,
                    arrivalTime: '08:30:00',
                    departureTime: null,
                    dayOffset: 1,
                    station: destStation,
                },
            ];
            const coachesList = [
                {
                    id: 'coach-1',
                    coachNumber: 1,
                    coachClassId: 'cls-1',
                    seatCount: 2,
                    coachClass: { code: 'FIRST_AC', nameEn: 'First AC', nameAr: 'أولى مكيفة' },
                    seats: [
                        { id: 's-10', seatNumber: '10', position: 'AISLE' },
                        { id: 's-2', seatNumber: '2', position: 'WINDOW' },
                    ],
                },
            ];
            const faresList = [{ coachClassId: 'cls-1', pricePiasters: 35000 }];

            const details = TripSearchMapper.mapTripDetails(
                trip,
                stopsList,
                coachesList,
                faresList,
                CAI_ID,
                ASW_ID,
                'ar',
            );

            expect(details).toEqual({
                trip_id: 'trip-980',
                schedule_id: 'sched-980',
                train_number: '980',
                train_type: 'VIP',
                train_name: 'VIP مكيف',
                service_date: '2026-11-20',
                status: 'SCHEDULED',
                delay_minutes: 0,
                stops: [
                    {
                        station_id: CAI_ID,
                        station_code: 'CAI',
                        station_name: 'القاهرة',
                        city: 'القاهرة',
                        stop_order: 1,
                        arrival_time: '',
                        departure_time: '20:00',
                        day_offset: 0,
                        is_selected_origin: true,
                        is_selected_destination: false,
                    },
                    {
                        station_id: ASW_ID,
                        station_code: 'ASW',
                        station_name: 'أسوان',
                        city: 'أسوان',
                        stop_order: 2,
                        arrival_time: '08:30',
                        departure_time: '',
                        day_offset: 1,
                        is_selected_origin: false,
                        is_selected_destination: true,
                    },
                ],
                coaches: [
                    {
                        coach_id: 'coach-1',
                        coach_number: 1,
                        class_id: 'cls-1',
                        class_code: 'FIRST_AC',
                        class_name: 'أولى مكيفة',
                        price_piasters: 35000,
                        available_seats: 2,
                        total_seats: 2,
                        seats: [
                            { seat_id: 's-2', seat_number: '2', position: 'WINDOW', is_available: true },
                            { seat_id: 's-10', seat_number: '10', position: 'AISLE', is_available: true },
                        ],
                    },
                ],
            });
        });
    });
});