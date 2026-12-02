import { Injectable } from '@nestjs/common';

export interface CandidateSeat {
    id: string;
    coachNo: number;
    seatNo: string;
    classCode: string;
    seatLayout: string;
    rowNo: number;
    seatColumn: string;
    adjacentSeatNo: string | null;
}

export interface AllocationRequest {
    passengerCount: number; // Must be 1..4
    excludedSeatIds?: Set<string>;
}

export type SeatingTier = 'SIDE_BY_SIDE' | 'SAME_COACH' | 'SPLIT';

export interface SplitNotice {
    code: 'SEATS_SPLIT_ACROSS_COACHES';
    messageAr: string;
    messageEn: string;
}

export interface AllocationResult {
    allocatedSeats: CandidateSeat[];
    tier: SeatingTier;
    splitNotice: SplitNotice | null;
}

export class InsufficientSeatsError extends Error {
    constructor(
        public readonly requested: number,
        public readonly available: number,
    ) {
        super(`Insufficient seats: requested ${requested}, available ${available}`);
        this.name = 'InsufficientSeatsError';
    }
}

export class InvalidGroupSizeError extends Error {
    constructor(public readonly passengerCount: number) {
        super(`Group size must be between 1 and 4 passengers, got ${passengerCount}`);
        this.name = 'InvalidGroupSizeError';
    }
}

@Injectable()
export class SeatAllocatorService {
    /**
     * Pure deterministic group seat allocator (1..4 passengers).
     * Strict priority tiers:
     *   1. SIDE_BY_SIDE: All passengers in the same row using true layout adjacency (not seat number sequence).
     *   2. SAME_COACH:   All passengers inside a single coach (always preferred over splitting across coaches).
     *   3. SPLIT:        Minimal number of coaches while maximizing adjacent pairs + deterministic tie-break.
     */
    allocate(freeSeats: CandidateSeat[], req: AllocationRequest): AllocationResult {
        const n = req.passengerCount;
        if (!Number.isInteger(n) || n < 1 || n > 4) {
            throw new InvalidGroupSizeError(n);
        }

        // Canonical deterministic sort: coachNo ASC -> rowNo ASC -> seatColumn ASC -> seatNo ASC
        const pool = (req.excludedSeatIds?.size
            ? freeSeats.filter((s) => !req.excludedSeatIds!.has(s.id))
            : [...freeSeats]
        ).sort((a, b) => this.cmpSeat(a, b));

        if (pool.length < n) {
            throw new InsufficientSeatsError(n, pool.length);
        }

        if (n === 1) {
            return this.buildResult([pool[0]], 'SIDE_BY_SIDE');
        }

        // Tier 1: SIDE_BY_SIDE (same row + true layout adjacency)
        const sideBySide = this.findSideBySideInRow(pool, n);
        if (sideBySide) {
            return this.buildResult(sideBySide, 'SIDE_BY_SIDE');
        }

        // Tier 2: SAME_COACH (single coach, maximizing adjacent pairs then minimal row span)
        const sameCoach = this.findBestSingleCoach(pool, n);
        if (sameCoach) {
            return this.buildResult(sameCoach, 'SAME_COACH');
        }

        // Tier 3: SPLIT (minimal coaches, maximizing adjacent pairs + deterministic tie-break)
        const split = this.findMinimalSplit(pool, n);
        return this.buildResult(split, 'SPLIT');
    }

    /**
     * Finds `n` seats in the exact same (coachNo, rowNo) where:
     * - For n = 2: seats MUST be true layout-adjacent (`adjacentSeatNo`), never across the aisle.
     * - For n = 3 or 4: row has >= n seats AND maximizes true adjacent pairs inside that row.
     */
    private findSideBySideInRow(pool: CandidateSeat[], n: number): CandidateSeat[] | null {
        const rows = this.groupBy(pool, (s) => `${s.coachNo}:${s.rowNo}`);
        let bestSelection: CandidateSeat[] | null = null;
        let bestPairs = -1;
        let bestRemainder = Number.POSITIVE_INFINITY;

        for (const rowSeats of rows.values()) {
            if (rowSeats.length < n) continue;

            if (n === 2) {
                const bySeatNo = new Map(rowSeats.map((s) => [s.seatNo, s]));
                for (const seat of rowSeats) {
                    const adj = seat.adjacentSeatNo ? bySeatNo.get(seat.adjacentSeatNo) : undefined;
                    if (adj && adj.id !== seat.id) {
                        const remainder = rowSeats.length - 2;
                        if (remainder < bestRemainder) {
                            bestRemainder = remainder;
                            bestSelection = [seat, adj].sort((a, b) => this.cmpSeat(a, b));
                        }
                        break;
                    }
                }
            } else {
                const picked = this.pickMaximizingAdjacentPairs(rowSeats, n);
                const pairs = this.countAdjacentPairs(picked);
                const remainder = rowSeats.length - n;
                if (
                    pairs > bestPairs ||
                    (pairs === bestPairs && remainder < bestRemainder)
                ) {
                    bestPairs = pairs;
                    bestRemainder = remainder;
                    bestSelection = picked;
                }
            }
        }

        return bestSelection;
    }

    /**
     * Picks `n` seats inside a single coach, strictly preferred over splitting across coaches.
     * Maximizes adjacent pairs first, then minimizes row spread, then best-fit coach capacity.
     */
    private findBestSingleCoach(pool: CandidateSeat[], n: number): CandidateSeat[] | null {
        const coaches = this.groupBy(pool, (s) => String(s.coachNo));
        let bestSelection: CandidateSeat[] | null = null;
        let bestPairs = -1;
        let bestRowSpan = Number.POSITIVE_INFINITY;
        let bestRemainder = Number.POSITIVE_INFINITY;

        for (const coachSeats of coaches.values()) {
            if (coachSeats.length < n) continue;

            const candidate = this.pickCompactMaximizingPairs(coachSeats, n);
            const pairs = this.countAdjacentPairs(candidate);
            const rowSpan = candidate[candidate.length - 1].rowNo - candidate[0].rowNo;
            const remainder = coachSeats.length - n;

            if (
                pairs > bestPairs ||
                (pairs === bestPairs && rowSpan < bestRowSpan) ||
                (pairs === bestPairs && rowSpan === bestRowSpan && remainder < bestRemainder)
            ) {
                bestPairs = pairs;
                bestRowSpan = rowSpan;
                bestRemainder = remainder;
                bestSelection = candidate;
            }
        }

        return bestSelection;
    }

    /**
     * Tier 3: Minimal number of coaches while preserving maximum adjacent pairs.
     * Tie-break rule: lowest coach number, then lowest row number, then seat column.
     */
    private findMinimalSplit(pool: CandidateSeat[], n: number): CandidateSeat[] {
        const coaches = Array.from(this.groupBy(pool, (s) => String(s.coachNo)).values());

        // Sort coaches by: fewest chunks needed (largest capacity first), tie-break by lowest coachNo
        const rankedCoaches = [...coaches].sort(
            (a, b) => b.length - a.length || a[0].coachNo - b[0].coachNo,
        );

        const selected: CandidateSeat[] = [];
        for (const coachSeats of rankedCoaches) {
            const needed = n - selected.length;
            if (needed <= 0) break;
            if (coachSeats.length <= needed) {
                selected.push(...coachSeats);
            } else {
                selected.push(...this.pickCompactMaximizingPairs(coachSeats, needed));
            }
        }

        return selected.sort((a, b) => this.cmpSeat(a, b));
    }

    private pickCompactMaximizingPairs(coachSeats: CandidateSeat[], n: number): CandidateSeat[] {
        let best = this.pickMaximizingAdjacentPairs(coachSeats.slice(0, n), n);
        let bestPairs = this.countAdjacentPairs(best);
        let bestSpan = best[best.length - 1].rowNo - best[0].rowNo;

        for (let i = 1; i <= coachSeats.length - n; i++) {
            const slice = coachSeats.slice(i, i + n);
            const pairs = this.countAdjacentPairs(slice);
            const span = slice[slice.length - 1].rowNo - slice[0].rowNo;
            if (pairs > bestPairs || (pairs === bestPairs && span < bestSpan)) {
                best = slice;
                bestPairs = pairs;
                bestSpan = span;
            }
        }
        return best;
    }

    private pickMaximizingAdjacentPairs(seats: CandidateSeat[], n: number): CandidateSeat[] {
        const byKey = new Map(seats.map((s) => [`${s.coachNo}:${s.seatNo}`, s]));
        const picked: CandidateSeat[] = [];
        const used = new Set<string>();

        // Pass 1: grab true adjacent pairs first
        for (const s of seats) {
            if (picked.length + 2 > n) break;
            if (used.has(s.id) || !s.adjacentSeatNo) continue;
            const partner = byKey.get(`${s.coachNo}:${s.adjacentSeatNo}`);
            if (partner && !used.has(partner.id)) {
                picked.push(s, partner);
                used.add(s.id);
                used.add(partner.id);
            }
        }

        // Pass 2: fill remaining single slots deterministically
        for (const s of seats) {
            if (picked.length >= n) break;
            if (!used.has(s.id)) {
                picked.push(s);
                used.add(s.id);
            }
        }

        return picked.sort((a, b) => this.cmpSeat(a, b));
    }

    private countAdjacentPairs(seats: CandidateSeat[]): number {
        const keys = new Set(seats.map((s) => `${s.coachNo}:${s.seatNo}`));
        let endpoints = 0;
        for (const s of seats) {
            if (s.adjacentSeatNo && keys.has(`${s.coachNo}:${s.adjacentSeatNo}`)) {
                endpoints++;
            }
        }
        return Math.floor(endpoints / 2);
    }

    private groupBy(
        seats: CandidateSeat[],
        keyFn: (s: CandidateSeat) => string,
    ): Map<string, CandidateSeat[]> {
        const map = new Map<string, CandidateSeat[]>();
        for (const s of seats) {
            const k = keyFn(s);
            const arr = map.get(k) ?? [];
            arr.push(s);
            map.set(k, arr);
        }
        return map;
    }

    private cmpSeat(a: CandidateSeat, b: CandidateSeat): number {
        return (
            a.coachNo - b.coachNo ||
            a.rowNo - b.rowNo ||
            a.seatColumn.localeCompare(b.seatColumn) ||
            a.seatNo.localeCompare(b.seatNo)
        );
    }

    private buildResult(seats: CandidateSeat[], tier: SeatingTier): AllocationResult {
        const sorted = [...seats].sort((a, b) => this.cmpSeat(a, b));
        return {
            allocatedSeats: sorted,
            tier,
            splitNotice:
                tier === 'SPLIT'
                    ? {
                        code: 'SEATS_SPLIT_ACROSS_COACHES',
                        messageAr:
                            'تنبيه: تم توزيع مقاعد المجموعة على أكثر من عربة لعدم توفر مقاعد كافية في عربة واحدة.',
                        messageEn:
                            'Notice: Group seats have been split across multiple coaches due to availability.',
                    }
                    : null,
        };
    }
}