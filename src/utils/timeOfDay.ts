/** Local-hour thresholds shared by daily check-ins, journal prompts, and wellbeing. */
export const CHECKIN_HOURS = {
    morning: 6,
    afternoon: 13,
    evening: 19,
    lateDay: 22,
} as const;

export type TimeOfDay = 'morning' | 'afternoon' | 'evening';

/** The journal/wellbeing slot for a local hour, aligned with `CHECKIN_HOURS`. */
export const timeOfDayForHour = (hour: number): TimeOfDay => {
    if (hour >= CHECKIN_HOURS.evening) return 'evening';
    if (hour >= CHECKIN_HOURS.afternoon) return 'afternoon';
    return 'morning';
};
