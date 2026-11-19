import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { CoachClass } from '../entities/coach-class.entity';
import { Train, TrainType } from '../entities/train.entity';
import { Coach, SeatLayoutType } from '../entities/coach.entity';
import { Seat, SeatPosition } from '../entities/seat.entity';
import { Schedule } from '../entities/schedule.entity';
import { ScheduleStop } from '../entities/schedule-stop.entity';
import { Station } from '../../stations/entities/station.entity';
import { TripSchedulerService } from '../services/trip-scheduler.service';

@Injectable()
export class TripsSeedService implements OnApplicationBootstrap {
    private readonly logger = new Logger(TripsSeedService.name);

    constructor(
        private readonly dataSource: DataSource,
        private readonly tripScheduler: TripSchedulerService,
    ) { }

    async onApplicationBootstrap(): Promise<void> {
        await this.seedBaseCatalogData();
        const published = await this.tripScheduler.generateRollingWindowTrips();
        if (published > 0) {
            this.logger.log(
                `Seeded and published ${published} scheduled trips (30-day window) with Outbox events.`,
            );
        }
    }

    private async seedBaseCatalogData(): Promise<void> {
        const trainRepo = this.dataSource.getRepository(Train);
        const existingTrains = await trainRepo.count();
        if (existingTrains > 0) {
            return;
        }

        const stationRepo = this.dataSource.getRepository(Station);
        const stations = await stationRepo.find();
        if (stations.length === 0) {
            this.logger.warn('No stations found; skipping trips seed.');
            return;
        }
        const stationByCode = new Map(stations.map((s) => [s.code, s]));

        // 1. تعريف درجات العربات بأسماء واضحة
        const coachClassRepo = this.dataSource.getRepository(CoachClass);
        const classes = await coachClassRepo.save([
            coachClassRepo.create({
                code: 'FIRST_AC',
                nameEn: 'First Class AC',
                nameAr: 'أولى مكيفة',
                displayOrder: 1,
            }),
            coachClassRepo.create({
                code: 'SECOND_AC',
                nameEn: 'Second Class AC',
                nameAr: 'ثانية مكيفة',
                displayOrder: 2,
            }),
            coachClassRepo.create({
                code: 'RUSSIAN_AC',
                nameEn: 'Third Class AC (Russian)',
                nameAr: 'ثالثة روسي مكيف',
                displayOrder: 3,
            }),
        ]);
        const classByCode = new Map(classes.map((c) => [c.code, c]));

        // 2. تعريف القطارات
        const trains = await trainRepo.save([
            trainRepo.create({
                trainNumber: '905',
                trainType: TrainType.TALGO,
                nameEn: 'Talgo Express (Cairo - Alexandria)',
                nameAr: 'قطار تالجو السريع (القاهرة - الإسكندرية)',
                isActive: true,
            }),
            trainRepo.create({
                trainNumber: '2006',
                trainType: TrainType.VIP,
                nameEn: 'Upper Egypt Night VIP (Cairo - Aswan)',
                nameAr: 'قطار VIP الصعيد الليلي (القاهرة - أسوان)',
                isActive: true,
            }),
            trainRepo.create({
                trainNumber: '1008',
                trainType: TrainType.RUSSIAN_AC,
                nameEn: 'Russian AC Express (Cairo - Aswan)',
                nameAr: 'قطار روسي مكيف (القاهرة - أسوان)',
                isActive: true,
            }),
        ]);

        // 3. إنشاء العربات والمقاعد بتخطيط 2+1 و 2+2 مع تحديد المقاعد المتجاورة
        const coachRepo = this.dataSource.getRepository(Coach);
        const seatRepo = this.dataSource.getRepository(Seat);

        const trainConfigs: Array<{
            train: Train;
            coaches: Array<{
                coachNumber: number;
                classCode: string;
                layout: SeatLayoutType;
                rows: number;
            }>;
        }> = [
                {
                    train: trains[0], // Talgo 905
                    coaches: [
                        { coachNumber: 1, classCode: 'FIRST_AC', layout: SeatLayoutType.TWO_PLUS_ONE, rows: 10 },
                        { coachNumber: 2, classCode: 'FIRST_AC', layout: SeatLayoutType.TWO_PLUS_ONE, rows: 10 },
                        { coachNumber: 3, classCode: 'SECOND_AC', layout: SeatLayoutType.TWO_PLUS_TWO, rows: 12 },
                        { coachNumber: 4, classCode: 'SECOND_AC', layout: SeatLayoutType.TWO_PLUS_TWO, rows: 12 },
                    ],
                },
                {
                    train: trains[1], // VIP 2006
                    coaches: [
                        { coachNumber: 1, classCode: 'FIRST_AC', layout: SeatLayoutType.TWO_PLUS_ONE, rows: 10 },
                        { coachNumber: 2, classCode: 'FIRST_AC', layout: SeatLayoutType.TWO_PLUS_ONE, rows: 10 },
                        { coachNumber: 3, classCode: 'SECOND_AC', layout: SeatLayoutType.TWO_PLUS_TWO, rows: 12 },
                        { coachNumber: 4, classCode: 'SECOND_AC', layout: SeatLayoutType.TWO_PLUS_TWO, rows: 12 },
                    ],
                },
                {
                    train: trains[2], // Russian AC 1008
                    coaches: [
                        { coachNumber: 1, classCode: 'RUSSIAN_AC', layout: SeatLayoutType.TWO_PLUS_TWO, rows: 14 },
                        { coachNumber: 2, classCode: 'RUSSIAN_AC', layout: SeatLayoutType.TWO_PLUS_TWO, rows: 14 },
                        { coachNumber: 3, classCode: 'RUSSIAN_AC', layout: SeatLayoutType.TWO_PLUS_TWO, rows: 14 },
                    ],
                },
            ];

        for (const cfg of trainConfigs) {
            for (const c of cfg.coaches) {
                const seatsPerRow = c.layout === SeatLayoutType.TWO_PLUS_ONE ? 3 : 4;
                const savedCoach = await coachRepo.save(
                    coachRepo.create({
                        trainId: cfg.train.id,
                        coachClassId: classByCode.get(c.classCode)!.id,
                        coachNumber: c.coachNumber,
                        seatCount: c.rows * seatsPerRow,
                        seatLayout: c.layout,
                    }),
                );

                const seats = this.buildCoachSeats(savedCoach.id, c.layout, c.rows);
                await seatRepo.save(seats);
            }
        }

        // 4. إنشاء جداول التشغيل ومحطات التوقف (Schedules & ScheduleStops)
        const scheduleRepo = this.dataSource.getRepository(Schedule);
        const stopRepo = this.dataSource.getRepository(ScheduleStop);

        const routeDefinitions: Array<{
            train: Train;
            stops: Array<{
                code: string;
                order: number;
                arr: string | null;
                dep: string | null;
                dayOffset: number;
            }>;
        }> = [
                {
                    train: trains[0], // Cairo -> Alexandria
                    stops: [
                        { code: 'CAI-RMS', order: 1, arr: null, dep: '08:00:00', dayOffset: 0 },
                        { code: 'GHR-TNT', order: 2, arr: '09:10:00', dep: '09:15:00', dayOffset: 0 },
                        { code: 'ALX-SDG', order: 3, arr: '10:35:00', dep: '10:40:00', dayOffset: 0 },
                        { code: 'ALX-MSR', order: 4, arr: '10:50:00', dep: null, dayOffset: 0 },
                    ],
                },
                {
                    train: trains[1], // Cairo -> Aswan (Night Train crossing midnight)
                    stops: [
                        { code: 'CAI-RMS', order: 1, arr: null, dep: '21:30:00', dayOffset: 0 },
                        { code: 'GIZ-GIZ', order: 2, arr: '21:50:00', dep: '21:55:00', dayOffset: 0 },
                        { code: 'ASY-ASY', order: 3, arr: '02:30:00', dep: '02:40:00', dayOffset: 1 },
                        { code: 'LXR-LXR', order: 4, arr: '06:45:00', dep: '07:00:00', dayOffset: 1 },
                        { code: 'ASW-ASW', order: 5, arr: '10:00:00', dep: null, dayOffset: 1 },
                    ],
                },
                {
                    train: trains[2], // Russian AC Cairo -> Aswan
                    stops: [
                        { code: 'CAI-RMS', order: 1, arr: null, dep: '11:00:00', dayOffset: 0 },
                        { code: 'GIZ-GIZ', order: 2, arr: '11:20:00', dep: '11:25:00', dayOffset: 0 },
                        { code: 'ASY-ASY', order: 3, arr: '16:30:00', dep: '16:40:00', dayOffset: 0 },
                        { code: 'LXR-LXR', order: 4, arr: '20:50:00', dep: '21:05:00', dayOffset: 0 },
                        { code: 'ASW-ASW', order: 5, arr: '00:15:00', dep: null, dayOffset: 1 },
                    ],
                },
            ];

        for (const route of routeDefinitions) {
            const validStops = route.stops.filter((s) => stationByCode.has(s.code));
            if (validStops.length < 2) continue;

            const savedSchedule = await scheduleRepo.save(
                scheduleRepo.create({
                    trainId: route.train.id,
                    isActive: true,
                }),
            );

            await stopRepo.save(
                validStops.map((s, idx) =>
                    stopRepo.create({
                        scheduleId: savedSchedule.id,
                        stationId: stationByCode.get(s.code)!.id,
                        stopOrder: idx + 1,
                        arrivalTime: s.arr,
                        departureTime: s.dep,
                        dayOffset: s.dayOffset,
                    }),
                ),
            );
        }
    }

    /**
     * بناء المقاعد بتخطيط 2+1 أو 2+2 مع تحديد المقعد المجاور في نفس الصف بدون ممر بينهما
     */
    private buildCoachSeats(
        coachId: string,
        layout: SeatLayoutType,
        rows: number,
    ): Seat[] {
        const seatRepo = this.dataSource.getRepository(Seat);
        const seats: Seat[] = [];
        let counter = 1;

        for (let row = 1; row <= rows; row++) {
            if (layout === SeatLayoutType.TWO_PLUS_ONE) {
                // صف 2+1: (A شباك + B ممر متجاوران) | ممر | (C شباك فردي)
                const sA = String(counter++);
                const sB = String(counter++);
                const sC = String(counter++);

                seats.push(
                    seatRepo.create({
                        coachId,
                        seatNumber: sA,
                        rowNumber: row,
                        seatColumn: 'A',
                        position: SeatPosition.WINDOW,
                        adjacentSeatNumber: sB,
                    }),
                    seatRepo.create({
                        coachId,
                        seatNumber: sB,
                        rowNumber: row,
                        seatColumn: 'B',
                        position: SeatPosition.AISLE,
                        adjacentSeatNumber: sA,
                    }),
                    seatRepo.create({
                        coachId,
                        seatNumber: sC,
                        rowNumber: row,
                        seatColumn: 'C',
                        position: SeatPosition.WINDOW,
                        adjacentSeatNumber: null,
                    }),
                );
            } else {
                // صف 2+2: (A شباك + B ممر متجاوران) | ممر | (C ممر + D شباك متجاوران)
                const sA = String(counter++);
                const sB = String(counter++);
                const sC = String(counter++);
                const sD = String(counter++);

                seats.push(
                    seatRepo.create({
                        coachId,
                        seatNumber: sA,
                        rowNumber: row,
                        seatColumn: 'A',
                        position: SeatPosition.WINDOW,
                        adjacentSeatNumber: sB,
                    }),
                    seatRepo.create({
                        coachId,
                        seatNumber: sB,
                        rowNumber: row,
                        seatColumn: 'B',
                        position: SeatPosition.AISLE,
                        adjacentSeatNumber: sA,
                    }),
                    seatRepo.create({
                        coachId,
                        seatNumber: sC,
                        rowNumber: row,
                        seatColumn: 'C',
                        position: SeatPosition.AISLE,
                        adjacentSeatNumber: sD,
                    }),
                    seatRepo.create({
                        coachId,
                        seatNumber: sD,
                        rowNumber: row,
                        seatColumn: 'D',
                        position: SeatPosition.WINDOW,
                        adjacentSeatNumber: sC,
                    }),
                );
            }
        }

        return seats;
    }
}