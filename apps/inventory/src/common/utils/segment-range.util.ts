export interface SegmentBounds {
    fromSeq: number;
    toSeq: number;
}

export class SegmentRangeUtil {

    static isValid(fromSeq: number, toSeq: number, stopCount: number): boolean {
        return (
            Number.isInteger(fromSeq) &&
            Number.isInteger(toSeq) &&
            Number.isInteger(stopCount) &&
            fromSeq >= 0 &&
            fromSeq < toSeq &&
            toSeq <= stopCount
        );
    }


    static overlaps(a: SegmentBounds, b: SegmentBounds): boolean {
        return a.fromSeq < b.toSeq && b.fromSeq < a.toSeq;
    }


    static toPgRange(fromSeq: number, toSeq: number): string {
        return `[${fromSeq},${toSeq})`;
    }
}