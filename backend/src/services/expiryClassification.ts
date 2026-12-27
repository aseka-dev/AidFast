
import { colomboToday } from './eligibleStock';

export type ExpiryCategory =
    | 'ALERT'
    | 'WARNING'
    | 'CRITICAL'
    | 'EXPIRED';

export interface ExpiryClassification {
    category: ExpiryCategory;
    daysUntilExpiry: number;
}

const DAY_IN_MS = 24 * 60 * 60 * 1000;

const CATEGORY_BY_MONTH: Record<number, ExpiryCategory> = {
    12: 'ALERT',
    9: 'WARNING',
    6: 'CRITICAL'
};

function addCalendarMonths(dateString: string, months: number): string {
    const [year, month, day] = dateString.split('-').map(Number);

    const targetMonth = month - 1 + months;
    const targetYear = year + Math.floor(targetMonth / 12);
    const normalizedMonth = targetMonth % 12;

    const lastDayOfTargetMonth = new Date(
        Date.UTC(targetYear, normalizedMonth + 1, 0)
    ).getUTCDate();

    const targetDay = Math.min(day, lastDayOfTargetMonth);

    return [
        targetYear,
        String(normalizedMonth + 1).padStart(2, '0'),
        String(targetDay).padStart(2, '0')
    ].join('-');
}

export function classifyExpiry(
    expiryDate: Date,
    asOf: Date,
    expiryAlertMonths: number[] = [12, 9, 6]
): ExpiryClassification {
    if (
        !(expiryDate instanceof Date) ||
        Number.isNaN(expiryDate.getTime()) ||
        !(asOf instanceof Date) ||
        Number.isNaN(asOf.getTime())
    ) {
        throw new Error('Invalid expiry or evaluation date');
    }

    if (
        !Array.isArray(expiryAlertMonths) ||
        expiryAlertMonths.length === 0 ||
        expiryAlertMonths.some(
            month =>
                !Number.isInteger(month) ||
                !Object.prototype.hasOwnProperty.call(
                    CATEGORY_BY_MONTH,
                    month
                )
        ) ||
        new Set(expiryAlertMonths).size !== expiryAlertMonths.length
    ) {
        throw new Error('Invalid expiry alert month settings');
    }

    const expiryDay = expiryDate.toISOString().slice(0, 10);
    const today = colomboToday(asOf);

    const expiryUtc = Date.parse(`${expiryDay}T00:00:00.000Z`);
    const todayUtc = Date.parse(`${today}T00:00:00.000Z`);

    const daysUntilExpiry = Math.round(
        (expiryUtc - todayUtc) / DAY_IN_MS
    );

    if (daysUntilExpiry < 0) {
        return {
            category: 'EXPIRED',
            daysUntilExpiry
        };
    }

    const thresholds = [...expiryAlertMonths].sort((a, b) => a - b);

    for (const months of thresholds) {
        const cutoffDate = addCalendarMonths(today, months);

        if (expiryDay <= cutoffDate) {
            return {
                category: CATEGORY_BY_MONTH[months],
                daysUntilExpiry
            };
        }
    }

    throw new Error('Batch is outside the expiry alert period');
}
