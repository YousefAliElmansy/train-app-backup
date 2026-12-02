import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Seat } from '../entities/seat.entity';
import { GetCoachLayoutInput } from '../types/trips.types';



@Injectable()
export class GetTrainLayoutUseCase {
    constructor(
        @InjectRepository(Seat)
        private readonly seatRepo: Repository<Seat>,
    ) { }

    async execute(data: GetCoachLayoutInput) {
        const layoutId = data.layoutId ?? data.layout_id ?? '';
        const layoutVersion = Number(data.layoutVersion ?? data.layout_version ?? 1);

        const rows = await this.seatRepo
            .createQueryBuilder('seat')
            .innerJoin('seat.coach', 'coach')
            .innerJoin('coach.coachClass', 'coachClass')
            .select([
                'coach.coachNumber AS "coachNumber"',
                'seat.seatNumber AS "seatNumber"',
                'coachClass.code AS "classCode"',
                `COALESCE(coach.seatLayout, '2+2') AS "seatLayout"`,
                'seat.rowNumber AS "rowNumber"',
                'seat.seatColumn AS "seatColumn"',
                'seat.adjacentSeatNumber AS "adjacentSeatNumber"',
            ])
            .where('coach.trainId = :trainId', { trainId: layoutId })
            .orderBy('coach.coachNumber', 'ASC')
            .addOrderBy('seat.rowNumber', 'ASC')
            .addOrderBy('seat.seatColumn', 'ASC')
            .getRawMany();

        return {
            layoutId,
            layoutVersion,
            seats: rows.map((r) => ({
                coachNumber: Number(r.coachNumber),
                seatNumber: r.seatNumber,
                classCode: r.classCode,
                seatLayout: r.seatLayout,
                rowNumber: Number(r.rowNumber),
                seatColumn: r.seatColumn,
                adjacentSeatNumber: r.adjacentSeatNumber ?? null,
            })),
        };
    }
}