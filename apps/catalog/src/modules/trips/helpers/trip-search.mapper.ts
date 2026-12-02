import { ScheduledTrip } from '../entities/scheduled-trip.entity';
import { Station } from '../../stations/entities/station.entity';
import { CairoTimeHelper } from './cairo-time.helper';
import { SearchFilterSortHelper } from './search-filter-sort.helper';
import { SeatAvailabilitySeam } from '../seams/seat-availability.seam';

export class TripSearchMapper {
    static readonly SALES_CUTOFF_MINUTES = 15;

    static buildBaseTripRecord(
        trip: ScheduledTrip,
        originStation: Station,
        destStation: Station,
        targetDate: string,
        coachClass: string | undefined,
        lang: 'ar' | 'en',
        cairoDateStr: string,
        cairoMinutesNow: number,
        stripStats: Map<string, { hasTrips: boolean; minPricePiasters: number }>,
    ) {
        const stops = [...(trip.schedule?.stops || [])].sort((a, b) => a.stopOrder - b.stopOrder);
        const originStop = stops.find((s) => s.stationId === originStation.id);
        const destStop = stops.find((s) => s.stationId === destStation.id);
        if (!originStop?.departureTime || !destStop?.arrivalTime) return null;

        const serviceDate = CairoTimeHelper.formatServiceDate(trip.serviceDate);
        const boardingDate = CairoTimeHelper.addDays(serviceDate, originStop.dayOffset);
        if (!stripStats.has(boardingDate)) return null;

        const depMinutes = CairoTimeHelper.timeToMinutes(originStop.departureTime);
        if (boardingDate < cairoDateStr) return null;
        if (boardingDate === cairoDateStr && depMinutes + trip.delayMinutes - this.SALES_CUTOFF_MINUTES <= cairoMinutesNow) {
            return null;
        }

        const capacityByClass = new Map<string, number>();
        for (const c of trip.train.coaches || []) {
            capacityByClass.set(c.coachClassId, (capacityByClass.get(c.coachClassId) || 0) + c.seatCount);
        }

        let baseClasses = (trip.fares || [])
            .sort((a, b) => (a.coachClass?.displayOrder ?? 0) - (b.coachClass?.displayOrder ?? 0))
            .map((fare) => ({
                class_id: fare.coachClassId,
                class_code: fare.coachClass.code,
                class_name: lang === 'en' ? fare.coachClass.nameEn : fare.coachClass.nameAr,
                price_piasters: fare.pricePiasters,
                total_seats: capacityByClass.get(fare.coachClassId) || 0,
            }));

        if (coachClass) {
            baseClasses = baseClasses.filter((c) => c.class_code === coachClass.toUpperCase());
            if (baseClasses.length === 0) return null;
        }

        const stat = stripStats.get(boardingDate)!;
        stat.hasTrips = true;
        if (baseClasses.length > 0) {
            const minPrice = Math.min(...baseClasses.map((c) => c.price_piasters));
            if (stat.minPricePiasters === 0 || minPrice < stat.minPricePiasters) {
                stat.minPricePiasters = minPrice;
            }
        }

        if (boardingDate !== targetDate) return null;

        const arrMinutes = CairoTimeHelper.timeToMinutes(destStop.arrivalTime);
        const dayDiff = destStop.dayOffset - originStop.dayOffset;

        return {
            trip_id: trip.id,
            schedule_id: trip.scheduleId,
            train_number: trip.train.trainNumber,
            train_type: trip.train.trainType,
            train_name: lang === 'en' ? trip.train.nameEn : trip.train.nameAr,
            service_date: serviceDate,
            departure_date: boardingDate,
            arrival_date: CairoTimeHelper.addDays(serviceDate, destStop.dayOffset),
            origin: {
                id: originStation.id,
                code: originStation.code,
                name: lang === 'en' ? originStation.name_en : originStation.name_ar,
                city: lang === 'en' ? originStation.city_en : originStation.city_ar,
            },
            destination: {
                id: destStation.id,
                code: destStation.code,
                name: lang === 'en' ? destStation.name_en : destStation.name_ar,
                city: lang === 'en' ? destStation.city_en : destStation.city_ar,
            },
            departure_time: originStop.departureTime.slice(0, 5),
            arrival_time: destStop.arrivalTime.slice(0, 5),
            arrival_day_offset: dayDiff,
            duration_minutes: dayDiff * 1440 + (arrMinutes - depMinutes),
            intermediate_stops_count: Math.max(0, destStop.stopOrder - originStop.stopOrder - 1),
            status: trip.status,
            delay_minutes: trip.delayMinutes,
            base_classes: baseClasses,
        };
    }

    static async mergeAvailability(
        rawTrips: any[],
        originId: string,
        destId: string,
        passengers: number,
        seatSeam: SeatAvailabilitySeam,
        cairoDateStr: string,
        cairoMinutesNow: number,
    ) {
        const validNow = rawTrips.filter((t) => {
            if (t.departure_date < cairoDateStr) return false;
            if (t.departure_date === cairoDateStr) {
                const depMins = SearchFilterSortHelper.toMinutes(t.departure_time);
                if (depMins + (t.delay_minutes || 0) - this.SALES_CUTOFF_MINUTES <= cairoMinutesNow) return false;
            }
            return true;
        });

        if (validNow.length === 0) return [];

        const targetDate = validNow[0].departure_date;
        const bulkQuery = validNow.map((t) => ({
            tripId: t.trip_id,
            classes: (t.base_classes || []).map((c: any) => ({
                classId: c.class_id,
                totalSeats: c.total_seats,
            })),
        }));

        const availabilityMap = await seatSeam.getBulkAvailableSeats({
            trips: bulkQuery,
            originStationId: originId,
            destinationStationId: destId,
            date: targetDate,
        });

        return validNow.map(({ base_classes, ...rest }) => {
            const classes = (base_classes || []).map((cls: any) => {
                const key = `${rest.trip_id}:${cls.class_id}`;
                const rawAvail = availabilityMap.has(key)
                    ? availabilityMap.get(key)
                    : null;

                const availableSeats: number | null =
                    rawAvail === null || rawAvail === undefined ? null : Number(rawAvail);
                const isSoldOut = availableSeats !== null && availableSeats === 0;
                const isAvailable =
                    availableSeats === null ? true : availableSeats >= passengers;

                return {
                    ...cls,
                    available_seats: availableSeats,
                    availability_status:
                        availableSeats === null
                            ? 'UNKNOWN'
                            : isSoldOut
                                ? 'SOLD_OUT'
                                : 'AVAILABLE',
                    is_available: isAvailable,
                    is_sold_out: isSoldOut,
                };
            });

            const allKnownAndZero =
                classes.length > 0 &&
                classes.every((c) => c.availability_status === 'SOLD_OUT');
            const anyUnknown = classes.some(
                (c) => c.availability_status === 'UNKNOWN',
            );

            return {
                ...rest,
                availability_status: allKnownAndZero
                    ? 'SOLD_OUT'
                    : anyUnknown
                        ? 'UNKNOWN'
                        : 'AVAILABLE',
                is_sold_out: allKnownAndZero,
                classes,
            };
        });
    }

    static buildBaseDayPayload(
        candidates: ScheduledTrip[],
        originStation: Station,
        destStation: Station,
        targetDate: string,
        coachClass: string | undefined,
        lang: 'ar' | 'en',
        cairoDateStr: string,
        cairoMinutesNow: number,
        maxDateStr: string,
        stripDates: string[],
        minSelectableDate: string = cairoDateStr,
    ) {
        const stripStats = new Map(
            stripDates.map((d) => [d, { hasTrips: false, minPricePiasters: 0 }]),
        );

        const rawTrips = candidates
            .map((t) =>
                this.buildBaseTripRecord(
                    t,
                    originStation,
                    destStation,
                    targetDate,
                    coachClass,
                    lang,
                    cairoDateStr,
                    cairoMinutesNow,
                    stripStats,
                ),
            )
            .filter(Boolean);

        const dateStrip = stripDates.map((d) => {
            const isSelectable = d >= minSelectableDate && d <= maxDateStr;
            const stat = stripStats.get(d)!;
            return {
                date: d,
                is_selected: d === targetDate,
                is_selectable: isSelectable,
                min_price_piasters: isSelectable ? stat.minPricePiasters : 0,
                has_trips: isSelectable ? stat.hasTrips : false,
            };
        });

        return {
            date_strip: dateStrip,
            raw_trips: rawTrips,
        };
    }

    static mapTripDetails(
        trip: ScheduledTrip,
        stopsList: any[],
        coachesList: any[],
        faresList: any[],
        originStationId: string | undefined,
        destinationStationId: string | undefined,
        lang: 'ar' | 'en',
    ) {
        const stops = stopsList.map((stop) => ({
            station_id: stop.stationId,
            station_code: stop.station.code,
            station_name: lang === 'en' ? stop.station.name_en : stop.station.name_ar,
            city: lang === 'en' ? stop.station.city_en : stop.station.city_ar,
            stop_order: stop.stopOrder,
            arrival_time: stop.arrivalTime ? stop.arrivalTime.slice(0, 5) : '',
            departure_time: stop.departureTime ? stop.departureTime.slice(0, 5) : '',
            day_offset: stop.dayOffset,
            is_selected_origin: stop.stationId === originStationId,
            is_selected_destination: stop.stationId === destinationStationId,
        }));

        const fareByClassId = new Map<string, number>(
            faresList.map((f) => [f.coachClassId, f.pricePiasters]),
        );

        const coaches = coachesList.map((coach) => {
            const seats = [...(coach.seats || [])]
                .sort((a, b) => Number(a.seatNumber) - Number(b.seatNumber))
                .map((seat) => ({
                    seat_id: seat.id,
                    seat_number: seat.seatNumber,
                    position: seat.position,
                    is_available: true,
                }));

            return {
                coach_id: coach.id,
                coach_number: coach.coachNumber,
                class_id: coach.coachClassId,
                class_code: coach.coachClass.code,
                class_name: lang === 'en' ? coach.coachClass.nameEn : coach.coachClass.nameAr,
                price_piasters: fareByClassId.get(coach.coachClassId) ?? 0,
                available_seats: seats.length,
                total_seats: coach.seatCount,
                seats,
            };
        });

        return {
            trip_id: trip.id,
            schedule_id: trip.scheduleId,
            train_number: trip.train.trainNumber,
            train_type: trip.train.trainType,
            train_name: lang === 'en' ? trip.train.nameEn : trip.train.nameAr,
            service_date: CairoTimeHelper.formatServiceDate(trip.serviceDate),
            status: trip.status,
            delay_minutes: trip.delayMinutes,
            stops,
            coaches,
        };
    }
}