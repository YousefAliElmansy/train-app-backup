import { SegmentRangeUtil } from './segment-range.util';

describe('SegmentRangeUtil', () => {
    describe('isValid', () => {
        it('should accept valid segments within stop bounds', () => {
            expect(SegmentRangeUtil.isValid(0, 1, 4)).toBe(true);
            expect(SegmentRangeUtil.isValid(1, 3, 4)).toBe(true);
            expect(SegmentRangeUtil.isValid(0, 4, 4)).toBe(true);
        });


        it('should reject non-integer numbers, NaN, and Infinity', () => {
            expect(SegmentRangeUtil.isValid(0.5, 2, 4)).toBe(false);
            expect(SegmentRangeUtil.isValid(0, 2.5, 4)).toBe(false);
            expect(SegmentRangeUtil.isValid(0, 2, 4.5)).toBe(false);
            expect(SegmentRangeUtil.isValid(Number.NaN, 2, 4)).toBe(false);
            expect(SegmentRangeUtil.isValid(0, Number.POSITIVE_INFINITY, 4)).toBe(false);
            expect(SegmentRangeUtil.isValid(Number.NEGATIVE_INFINITY, 2, 4)).toBe(false);
        });
    });

    describe('overlaps', () => {
        it('should return true for overlapping segments', () => {
            expect(
                SegmentRangeUtil.overlaps(
                    { fromSeq: 0, toSeq: 2 },
                    { fromSeq: 1, toSeq: 3 },
                ),
            ).toBe(true);
            expect(
                SegmentRangeUtil.overlaps(
                    { fromSeq: 1, toSeq: 4 },
                    { fromSeq: 2, toSeq: 3 },
                ),
            ).toBe(true);
        });

        it('should return false for touching or disjoint segments', () => {
            expect(
                SegmentRangeUtil.overlaps(
                    { fromSeq: 0, toSeq: 2 },
                    { fromSeq: 2, toSeq: 3 },
                ),
            ).toBe(false);
            expect(
                SegmentRangeUtil.overlaps(
                    { fromSeq: 2, toSeq: 3 },
                    { fromSeq: 0, toSeq: 2 },
                ),
            ).toBe(false);
            expect(
                SegmentRangeUtil.overlaps(
                    { fromSeq: 0, toSeq: 1 },
                    { fromSeq: 2, toSeq: 4 },
                ),
            ).toBe(false);
        });
    });

    describe('toPgRange', () => {
        it('should format segment bounds as half-open Postgres int4range string', () => {
            expect(SegmentRangeUtil.toPgRange(0, 2)).toBe('[0,2)');
            expect(SegmentRangeUtil.toPgRange(2, 3)).toBe('[2,3)');
        });
    });
});