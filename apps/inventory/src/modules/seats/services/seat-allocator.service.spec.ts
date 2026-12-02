import {
    CandidateSeat,
    InsufficientSeatsError,
    InvalidGroupSizeError,
    SeatAllocatorService,
} from './seat-allocator.service';

function makeSeat(
    coachNo: number,
    rowNo: number,
    seatColumn: string,
    seatNo: string,
    adjacentSeatNo: string | null = null,
    seatLayout = '2+2',
    classCode = 'SECOND_AC',
): CandidateSeat {
    return {
        id: `seat-${coachNo}-${seatNo}`,
        coachNo,
        seatNo,
        classCode,
        seatLayout,
        rowNo,
        seatColumn,
        adjacentSeatNo,
    };
}

/**
 * Builds a standard 2+2 row where A<->B are adjacent on the left,
 * C<->D are adjacent on the right, and an aisle separates B and C.
 */
function make2x2Row(coachNo: number, rowNo: number): CandidateSeat[] {
    return [
        makeSeat(coachNo, rowNo, 'A', `${rowNo}A`, `${rowNo}B`),
        makeSeat(coachNo, rowNo, 'B', `${rowNo}B`, `${rowNo}A`),
        makeSeat(coachNo, rowNo, 'C', `${rowNo}C`, `${rowNo}D`),
        makeSeat(coachNo, rowNo, 'D', `${rowNo}D`, `${rowNo}C`),
    ];
}

describe('SeatAllocatorService (SEAT-2 Deterministic Group Allocator)', () => {
    let allocator: SeatAllocatorService;

    beforeEach(() => {
        allocator = new SeatAllocatorService();
    });

    it('validates group size strictly between 1 and 4 passengers', () => {
        const pool = make2x2Row(1, 1);

        expect(() => allocator.allocate(pool, { passengerCount: 0 })).toThrow(
            InvalidGroupSizeError,
        );
        expect(() => allocator.allocate(pool, { passengerCount: 5 })).toThrow(
            InvalidGroupSizeError,
        );
        expect(() => allocator.allocate(pool, { passengerCount: 2.5 })).toThrow(
            InvalidGroupSizeError,
        );
    });

    it('throws InsufficientSeatsError when available seats are fewer than passengerCount', () => {
        const pool = [makeSeat(1, 1, 'A', '1A', '1B'), makeSeat(1, 1, 'B', '1B', '1A')];

        expect(() => allocator.allocate(pool, { passengerCount: 3 })).toThrow(
            InsufficientSeatsError,
        );
    });

    it('allocates a single passenger deterministically to the first canonical seat with SIDE_BY_SIDE tier', () => {
        const pool = [
            makeSeat(2, 1, 'A', '1A', '1B'),
            makeSeat(1, 3, 'C', '3C', '3D'),
            makeSeat(1, 2, 'B', '2B', '2A'),
        ];

        const result = allocator.allocate(pool, { passengerCount: 1 });

        expect(result.tier).toBe('SIDE_BY_SIDE');
        expect(result.splitNotice).toBeNull();
        expect(result.allocatedSeats.map((s) => `${s.coachNo}:${s.seatNo}`)).toEqual(['1:2B']);
    });

    it('Tier 1 (SIDE_BY_SIDE): pairs 2 passengers using true layout adjacency and never across the aisle', () => {
        // Row 1 only has aisle-separated seats (1B and 1C, adjacentSeatNo is 1A / 1D which are taken)
        // Row 2 has a true adjacent pair (2C and 2D)
        const pool = [
            makeSeat(1, 1, 'B', '1B', '1A'),
            makeSeat(1, 1, 'C', '1C', '1D'),
            makeSeat(1, 2, 'C', '2C', '2D'),
            makeSeat(1, 2, 'D', '2D', '2C'),
        ];

        const result = allocator.allocate(pool, { passengerCount: 2 });

        expect(result.tier).toBe('SIDE_BY_SIDE');
        expect(result.splitNotice).toBeNull();
        expect(result.allocatedSeats.map((s) => s.seatNo)).toEqual(['2C', '2D']);
    });

    it('Tier 1 (SIDE_BY_SIDE): seats 3 or 4 passengers together in the same row maximizing adjacent pairs', () => {
        const pool = [
            ...make2x2Row(1, 1),
            ...make2x2Row(1, 2),
        ];

        const res3 = allocator.allocate(pool, { passengerCount: 3 });
        expect(res3.tier).toBe('SIDE_BY_SIDE');
        expect(res3.splitNotice).toBeNull();
        expect(res3.allocatedSeats.map((s) => s.seatNo)).toEqual(['1A', '1B', '1C']);

        const res4 = allocator.allocate(pool, { passengerCount: 4 });
        expect(res4.tier).toBe('SIDE_BY_SIDE');
        expect(res4.splitNotice).toBeNull();
        expect(res4.allocatedSeats.map((s) => s.seatNo)).toEqual(['1A', '1B', '1C', '1D']);
    });

    it('Tier 2 (SAME_COACH): keeps all passengers in one scattered coach rather than splitting across coaches with adjacent pairs', () => {
        // Coach 1 has 3 scattered seats across different rows (no side-by-side row of 3)
        // Coach 2 has a complete 4-seat row (which could easily offer adjacent pairs if split)
        // Rule: SAME_COACH for all 3 passengers strictly beats splitting across coaches!
        const pool = [
            makeSeat(1, 1, 'A', '1A', '1B'),
            makeSeat(1, 4, 'D', '4D', '4C'),
            makeSeat(1, 8, 'B', '8B', '8A'),
            makeSeat(2, 1, 'A', '1A', '1B'),
            makeSeat(2, 1, 'B', '1B', '1A'),
        ];

        const result = allocator.allocate(pool, { passengerCount: 3 });

        expect(result.tier).toBe('SAME_COACH');
        expect(result.splitNotice).toBeNull();
        expect(result.allocatedSeats.every((s) => s.coachNo === 1)).toBe(true);
        expect(result.allocatedSeats.map((s) => s.seatNo)).toEqual(['1A', '4D', '8B']);
    });

    it('Tier 3 (SPLIT): uses minimal coaches, preserves adjacent pairs, applies deterministic tie-break, and emits bilingual notice', () => {
        // Coach 1 has 2 seats (1A, 1B adjacent)
        // Coach 2 has 1 seat (5D)
        // Coach 3 has 2 seats (2C, 2D adjacent)
        // Group of 4 must split across minimum 2 coaches (Coach 1 + Coach 3, skipping Coach 2)
        const pool = [
            makeSeat(1, 1, 'A', '1A', '1B'),
            makeSeat(1, 1, 'B', '1B', '1A'),
            makeSeat(2, 5, 'D', '5D', '5C'),
            makeSeat(3, 2, 'C', '2C', '2D'),
            makeSeat(3, 2, 'D', '2D', '2C'),
        ];

        const result = allocator.allocate(pool, { passengerCount: 4 });

        expect(result.tier).toBe('SPLIT');
        expect(result.allocatedSeats.map((s) => `${s.coachNo}:${s.seatNo}`)).toEqual([
            '1:1A',
            '1:1B',
            '3:2C',
            '3:2D',
        ]);
        expect(result.splitNotice).not.toBeNull();
        expect(result.splitNotice?.code).toBe('SEATS_SPLIT_ACROSS_COACHES');
        expect(result.splitNotice?.messageAr).toBeTruthy();
        expect(result.splitNotice?.messageEn).toBeTruthy();
    });

    it('Fresh snapshot retry (excludedSeatIds): deterministically re-allocates when a concurrent passenger grabs a seat', () => {
        const pool = [
            makeSeat(1, 1, 'A', '1A', '1B'),
            makeSeat(1, 1, 'B', '1B', '1A'),
            makeSeat(1, 2, 'A', '2A', '2B'),
            makeSeat(1, 2, 'B', '2B', '2A'),
        ];

        // First attempt selects 1A + 1B
        const attempt1 = allocator.allocate(pool, { passengerCount: 2 });
        expect(attempt1.allocatedSeats.map((s) => s.seatNo)).toEqual(['1A', '1B']);

        // Concurrent user grabs seat-1-1A -> retry excludes it and selects 2A + 2B
        const attempt2 = allocator.allocate(pool, {
            passengerCount: 2,
            excludedSeatIds: new Set(['seat-1-1A']),
        });
        expect(attempt2.tier).toBe('SIDE_BY_SIDE');
        expect(attempt2.allocatedSeats.map((s) => s.seatNo)).toEqual(['2A', '2B']);
    });

    it('is 100% deterministic regardless of input array order', () => {
        const ordered = [...make2x2Row(1, 1), ...make2x2Row(1, 2)];
        const shuffled = [...ordered].reverse();

        const resA = allocator.allocate(ordered, { passengerCount: 3 });
        const resB = allocator.allocate(shuffled, { passengerCount: 3 });

        expect(resA).toEqual(resB);
    });
});