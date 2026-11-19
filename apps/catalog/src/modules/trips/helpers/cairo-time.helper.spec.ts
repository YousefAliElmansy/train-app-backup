import { CairoTimeHelper } from './cairo-time.helper';

describe('CairoTimeHelper', () => {
    afterEach(() => {
        jest.useRealTimers();
    });

    describe('getNowInfo', () => {
        it('should return Cairo local date and minutes from midnight (winter time UTC+2)', () => {
            // 2026-11-19T22:30:00Z -> 2026-11-20 00:30 in Africa/Cairo (UTC+2)
            jest.useFakeTimers().setSystemTime(new Date('2026-11-19T22:30:00.000Z'));

            const result = CairoTimeHelper.getNowInfo();

            expect(result).toEqual({
                cairoDateStr: '2026-11-20',
                cairoMinutesNow: 30,
            });
        });

        it('should handle Cairo daylight saving time (summer time UTC+3)', () => {
            // 2026-07-15T10:15:00Z -> 2026-07-15 13:15 in Africa/Cairo (UTC+3)
            jest.useFakeTimers().setSystemTime(new Date('2026-07-15T10:15:00.000Z'));

            const result = CairoTimeHelper.getNowInfo();

            expect(result).toEqual({
                cairoDateStr: '2026-07-15',
                cairoMinutesNow: 13 * 60 + 15,
            });
        });
    });

    describe('addDays', () => {
        it('should add positive days across month and year boundaries', () => {
            expect(CairoTimeHelper.addDays('2026-11-19', 0)).toBe('2026-11-19');
            expect(CairoTimeHelper.addDays('2026-11-29', 3)).toBe('2026-12-02');
            expect(CairoTimeHelper.addDays('2026-12-30', 5)).toBe('2027-01-04');
        });

        it('should subtract days when given negative offsets', () => {
            expect(CairoTimeHelper.addDays('2026-03-01', -1)).toBe('2026-02-28');
            expect(CairoTimeHelper.addDays('2026-01-01', -2)).toBe('2025-12-30');
        });
    });

    describe('timeToMinutes', () => {
        it('should convert HH:MM and HH:MM:SS strings to total minutes', () => {
            expect(CairoTimeHelper.timeToMinutes('00:00')).toBe(0);
            expect(CairoTimeHelper.timeToMinutes('08:45')).toBe(525);
            expect(CairoTimeHelper.timeToMinutes('20:15:30')).toBe(1215);
        });
    });

    describe('formatServiceDate', () => {
        it('should return string input as-is and format Date objects to YYYY-MM-DD', () => {
            expect(CairoTimeHelper.formatServiceDate('2026-11-20')).toBe('2026-11-20');
            expect(CairoTimeHelper.formatServiceDate(new Date('2026-11-20T00:00:00.000Z'))).toBe('2026-11-20');
        });
    });
});