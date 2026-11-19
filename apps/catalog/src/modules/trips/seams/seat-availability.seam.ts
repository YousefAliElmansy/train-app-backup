import { Injectable } from '@nestjs/common';

export interface SeatAvailabilityQuery {
    tripId: string;
    coachClassId: string;
    originStationId: string;
    destinationStationId: string;
    totalClassSeats: number;
}

@Injectable()
export class SeatAvailabilitySeam {
    async getAvailableSeats(query: SeatAvailabilityQuery): Promise<number> {
        return query.totalClassSeats;
    }
}