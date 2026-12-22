import type { DailyLog } from '../services/dailyLogService';
import { parseJournalDocument } from './journalContent';
import { readingIndex, readingsFromLog } from './wellbeing';

const CHECKIN_HOURS = {
    morning: 6,
    afternoon: 13,
    evening: 19,
    lateDay: 22,
} as const;

export interface DailyCheckin {
    label: string;
    to: string;
}

const hasText = (value: string | null | undefined): boolean =>
    typeof value === 'string' && value.replace(/<[^>]*>/g, '').trim().length > 0;

/**
 * Returns unfinished check-ins whose usual time of day has arrived.
 * Earlier items stay visible later in the day until they are completed.
 */
export const dailyCheckinsFor = (log: DailyLog | null | undefined, hour: number): DailyCheckin[] => {
    const items: DailyCheckin[] = [];
    const document = parseJournalDocument(log?.journal_entry, {
        morning: log?.journal_morning ?? '',
        midday: '',
        evening: log?.journal_evening ?? '',
        links: log?.journal_links ?? [],
    });
    const readings = readingsFromLog(log);

    if (hour >= CHECKIN_HOURS.morning) {
        if (!hasText(document.morning)) items.push({ label: 'Morning journal', to: '/Journal' });
        if (readingIndex(readings.morning) == null) items.push({ label: 'Morning wellbeing', to: '/Journal' });
        if (!log?.no_sleep && !log?.wake_time) items.push({ label: 'Wake time', to: '/Daily-Log' });
        if (!log?.no_sleep && log?.morning_feel == null) items.push({ label: 'Sleep feel', to: '/Daily-Log' });
    }

    if (hour >= CHECKIN_HOURS.afternoon && readingIndex(readings.afternoon) == null) {
        items.push({ label: 'Afternoon wellbeing', to: '/Journal' });
    }

    if (hour >= CHECKIN_HOURS.evening) {
        if (!hasText(document.evening)) items.push({ label: 'Evening journal', to: '/Journal' });
        if (readingIndex(readings.evening) == null) items.push({ label: 'Evening wellbeing', to: '/Journal' });
    }

    if (hour >= CHECKIN_HOURS.lateDay) {
        if (!log?.cheat_day && log?.calories == null) items.push({ label: 'Food & nutrition', to: '/Nutrition' });
        if (!log?.no_sleep && !log?.bedtime) items.push({ label: 'Bedtime', to: '/Daily-Log' });
    }

    return items;
};
