export class CairoTimeHelper {
    static getNowInfo(): { cairoDateStr: string; cairoMinutesNow: number } {
        const now = new Date();
        const cairoDateStr = now.toLocaleDateString('en-CA', {
            timeZone: 'Africa/Cairo',
        });
        const [hours, minutes] = now
            .toLocaleTimeString('en-GB', { timeZone: 'Africa/Cairo', hour12: false })
            .split(':')
            .map(Number);

        return {
            cairoDateStr,
            cairoMinutesNow: hours * 60 + minutes,
        };
    }

    static addDays(dateStr: string, days: number): string {
        const [y, m, d] = dateStr.split('-').map(Number);
        const dt = new Date(Date.UTC(y, m - 1, d + days));
        return dt.toISOString().slice(0, 10);
    }

    static timeToMinutes(timeStr: string): number {
        const [h, m] = timeStr.split(':').map(Number);
        return h * 60 + m;
    }

    static formatServiceDate(serviceDate: string | Date): string {
        return typeof serviceDate === 'string'
            ? serviceDate
            : new Date(serviceDate).toISOString().slice(0, 10);
    }
}