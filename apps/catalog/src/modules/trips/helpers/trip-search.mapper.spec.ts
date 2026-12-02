import { TripSearchMapper } from './trip-search.mapper';
import { SeatAvailabilitySeam } from '../seams/seat-availability.seam';

describe('TripSearchMapper', () => {
    const cairoDateStr = '2026-11-25';
    const cairoMinutesNow = 8 * 60;
    const maxDateStr = '2026-12-25';
    const stripDates = ['2026-11-24', '2026-11-25', '2026-11-26'];

    const originStation: any = {
        id: 'st-cairo',
        code: 'CAI',
        name_ar: 'القاهرة',
        name_en: 'Cairo',
        city_ar: 'القاهرة',
        city_en: 'Cairo',
    };

    const destStation: any = {
        id: 'st-alex',
        code: 'ALY',
        name_ar: 'الإسكندرية',
        name_en: 'Alexandria',
        city_ar: 'الإسكندرية',
        city_en: 'Alexandria',
    };

    const createMockTrip = (overrides: any = {}): any => ({
        id: 'trip-1',
        scheduleId: 'sched-1',
        serviceDate: '2026-11-25',
        status: 'SCHEDULED',
        delayMinutes: 0,
        train: {
            trainNumber: '905',
            trainType: 'VIP',
            nameAr: 'قطار VIP',
            nameEn: 'VIP Train',
            coaches: [
                { coachClassId: 'cls-1', seatCount: 40 },
                { coachClassId: 'cls-2', seatCount: 80 },
            ],
        },
        fares: [
            {
                coachClassId: 'cls-1',
                pricePiasters: 15000,
                coachClass: { code: 'FIRST_AC', nameAr: 'أولى مكيفة', nameEn: 'First AC', displayOrder: 1 },
            },
            {
                coachClassId: 'cls-2',
                pricePiasters: 10000,
                coachClass: { code: 'SECOND_AC', nameAr: 'تانية مكيفة', nameEn: 'Second AC', displayOrder: 2 },
            },
        ],
        schedule: {
            stops: [
                { stationId: 'st-cairo', stopOrder: 1, departureTime: '10:00:00', arrivalTime: null, dayOffset: 0 },
                { stationId: 'st-tanta', stopOrder: 2, departureTime: '11:15:00', arrivalTime: '11:10:00', dayOffset: 0 },
                { stationId: 'st-alex', stopOrder: 3, departureTime: null, arrivalTime: '12:30:00', dayOffset: 0 },
            ],
        },
        ...overrides,
    });

    describe('buildBaseDayPayload', () => {
        it('should build base trips and populate date_strip stats correctly', () => {
            const trips = [
                createMockTrip({ id: 'trip-today', serviceDate: '2026-11-25' }),
                createMockTrip({ id: 'trip-tomorrow', serviceDate: '2026-11-26' }),
            ];

            const result = TripSearchMapper.buildBaseDayPayload(
                trips,
                originStation,
                destStation,
                '2026-11-25',
                undefined,
                'ar',
                cairoDateStr,
                cairoMinutesNow,
                maxDateStr,
                stripDates,
            );

            // اليوم المستهدف فيه رحلة واحدة فقط
            expect(result.raw_trips).toHaveLength(1);
            expect(result.raw_trips[0]?.trip_id).toBe('trip-today');
            expect(result.raw_trips[0]?.duration_minutes).toBe(150);
            expect(result.raw_trips[0]?.intermediate_stops_count).toBe(1);

            // شريط التواريخ يسجل أقل سعر وتوفر الرحلات لكل يوم
            const todayStrip = result.date_strip.find((d) => d.date === '2026-11-25');
            const tomorrowStrip = result.date_strip.find((d) => d.date === '2026-11-26');
            const yesterdayStrip = result.date_strip.find((d) => d.date === '2026-11-24');

            expect(todayStrip).toEqual({
                date: '2026-11-25',
                is_selected: true,
                is_selectable: true,
                min_price_piasters: 10000,
                has_trips: true,
            });
            expect(tomorrowStrip?.has_trips).toBe(true);
            expect(tomorrowStrip?.min_price_piasters).toBe(10000);
            expect(yesterdayStrip?.is_selectable).toBe(false);
        });

        it('should filter out trips within the 15-minute sales cutoff window', () => {
            // الوقت الحالي 08:00 والقطار يقوم 08:10 (أقل من 15 دقيقة)
            const cutoffTrip = createMockTrip({
                schedule: {
                    stops: [
                        { stationId: 'st-cairo', stopOrder: 1, departureTime: '08:10:00', arrivalTime: null, dayOffset: 0 },
                        { stationId: 'st-alex', stopOrder: 2, departureTime: null, arrivalTime: '10:30:00', dayOffset: 0 },
                    ],
                },
            });

            const result = TripSearchMapper.buildBaseDayPayload(
                [cutoffTrip],
                originStation,
                destStation,
                '2026-11-25',
                undefined,
                'en',
                cairoDateStr,
                cairoMinutesNow,
                maxDateStr,
                stripDates,
            );

            expect(result.raw_trips).toHaveLength(0);
        });
    });

    describe('mergeAvailability', () => {
        let seatSeamMock: SeatAvailabilitySeam;

        beforeEach(() => {
            seatSeamMock = {
                getBulkAvailableSeats: jest.fn(),
                getAvailableSeats: jest.fn(),
            } as unknown as SeatAvailabilitySeam;
        });

        it('should return empty array without calling seatSeam when no valid trips remain', async () => {
            const result = await TripSearchMapper.mergeAvailability(
                [],
                'st-cairo',
                'st-alex',
                2,
                seatSeamMock,
                cairoDateStr,
                cairoMinutesNow,
            );

            expect(result).toEqual([]);
            expect(seatSeamMock.getBulkAvailableSeats).not.toHaveBeenCalled();
        });

        it('should call getBulkAvailableSeats once and map availability flags properly', async () => {
            const rawTrips = [
                {
                    trip_id: 'trip-1',
                    departure_date: '2026-11-25',
                    departure_time: '10:00',
                    delay_minutes: 0,
                    base_classes: [
                        { class_id: 'cls-1', class_code: 'FIRST_AC', total_seats: 40 },
                        { class_id: 'cls-2', class_code: 'SECOND_AC', total_seats: 80 },
                    ],
                },
            ];

            (seatSeamMock.getBulkAvailableSeats as jest.Mock).mockResolvedValue(
                new Map([
                    ['trip-1:cls-1', 0], // نفدت التذاكر
                    ['trip-1:cls-2', 3], // متاح 3 مقاعد
                ]),
            );

            const result = await TripSearchMapper.mergeAvailability(
                rawTrips,
                'st-cairo',
                'st-alex',
                2, // مطلوب مقعدين
                seatSeamMock,
                cairoDateStr,
                cairoMinutesNow,
            );

            expect(seatSeamMock.getBulkAvailableSeats).toHaveBeenCalledTimes(1);
            expect(result).toHaveLength(1);
            expect(result[0].is_sold_out).toBe(false);

            const firstClass = result[0].classes.find((c: any) => c.class_id === 'cls-1');
            const secondClass = result[0].classes.find((c: any) => c.class_id === 'cls-2');

            expect(firstClass).toMatchObject({
                available_seats: 0,
                is_available: false,
                is_sold_out: true,
            });
            expect(secondClass).toMatchObject({
                available_seats: 3,
                is_available: true,
                is_sold_out: false,
            });
        });

        it('should mark the entire trip as sold out when all classes have 0 available seats', async () => {
            const rawTrips = [
                {
                    trip_id: 'trip-1',
                    departure_date: '2026-11-25',
                    departure_time: '10:00',
                    delay_minutes: 0,
                    base_classes: [{ class_id: 'cls-1', class_code: 'FIRST_AC', total_seats: 40 }],
                },
            ];

            (seatSeamMock.getBulkAvailableSeats as jest.Mock).mockResolvedValue(
                new Map([['trip-1:cls-1', 0]]),
            );

            const result = await TripSearchMapper.mergeAvailability(
                rawTrips,
                'st-cairo',
                'st-alex',
                1,
                seatSeamMock,
                cairoDateStr,
                cairoMinutesNow,
            );

            expect(result[0].is_sold_out).toBe(true);
        });
    });

    describe('mapTripDetails', () => {
        it('should map stops, coaches, fares, and sorted seats correctly', () => {
            const trip = createMockTrip();
            const stopsList = [
                {
                    stationId: 'st-cairo',
                    stopOrder: 1,
                    arrivalTime: null,
                    departureTime: '10:00:00',
                    dayOffset: 0,
                    station: originStation,
                },
                {
                    stationId: 'st-alex',
                    stopOrder: 2,
                    arrivalTime: '12:30:00',
                    departureTime: null,
                    dayOffset: 0,
                    station: destStation,
                },
            ];

            const coachesList = [
                {
                    id: 'coach-1',
                    coachNumber: '1',
                    coachClassId: 'cls-1',
                    seatCount: 2,
                    coachClass: { code: 'FIRST_AC', nameAr: 'أولى مكيفة', nameEn: 'First AC' },
                    seats: [
                        { id: 's-2', seatNumber: '2', position: 'AISLE' },
                        { id: 's-1', seatNumber: '1', position: 'WINDOW' },
                    ],
                },
            ];

            const faresList = [{ coachClassId: 'cls-1', pricePiasters: 15000 }];

            const details = TripSearchMapper.mapTripDetails(
                trip,
                stopsList,
                coachesList,
                faresList,
                'st-cairo',
                'st-alex',
                'en',
            );

            expect(details.stops[0].is_selected_origin).toBe(true);
            expect(details.stops[1].is_selected_destination).toBe(true);
            expect(details.coaches[0].price_piasters).toBe(15000);
            expect(details.coaches[0].seats.map((s) => s.seat_number)).toEqual(['1', '2']);
        });
    });
});