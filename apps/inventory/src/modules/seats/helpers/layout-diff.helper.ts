import { LayoutSeatSpec } from '../seams/catalog-layout.seam';

export interface OccupiedSeatRecord {
    seatId: string;
    coachNumber: number;
    seatNumber: string;
}

export interface LayoutDiffResult {
    hasOccupiedRemovals: boolean;
    removedOccupiedSeats: OccupiedSeatRecord[];
}

export class LayoutDiffHelper {
    private static key(coachNumber: number, seatNumber: string): string {
        return `${coachNumber}:${seatNumber}`;
    }

    static detectOccupiedRemovals(
        occupiedSeats: OccupiedSeatRecord[],
        incomingLayoutSeats: LayoutSeatSpec[],
    ): LayoutDiffResult {
        if (occupiedSeats.length === 0) {
            return { hasOccupiedRemovals: false, removedOccupiedSeats: [] };
        }

        const incomingSet = new Set<string>(
            incomingLayoutSeats.map((s) => this.key(s.coachNumber, s.seatNumber)),
        );

        const removedOccupiedSeats = occupiedSeats.filter(
            (occ) => !incomingSet.has(this.key(occ.coachNumber, occ.seatNumber)),
        );

        return {
            hasOccupiedRemovals: removedOccupiedSeats.length > 0,
            removedOccupiedSeats,
        };
    }
}