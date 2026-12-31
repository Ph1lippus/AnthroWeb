import type {
    Medication,
    MedicationLog,
    MedicationSchedule,
} from '../services/healthService';

/**
 * Working out which doses are due on a given day.
 *
 * `days_of_week` is ISO (Monday = 1, Sunday = 7), which is how the form labels
 * them and how the database CHECK is written. `Date.getDay()` is Sunday = 0, so
 * the conversion lives here rather than being repeated at every call site.
 */

export const isoWeekday = (date: string): number => {
    const day = new Date(`${date}T00:00:00`).getDay();
    return day === 0 ? 7 : day;
};

export const isoDate = (date: Date): string =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** Whether a schedule fires on `date`, ignoring whether a log exists. */
export const scheduleAppliesOn = (schedule: MedicationSchedule, date: string): boolean => {
    if (!schedule.days_of_week.includes(isoWeekday(date))) return false;
    if (schedule.starts_on && date < schedule.starts_on) return false;
    if (schedule.ends_on && date > schedule.ends_on) return false;
    return true;
};

export const medicationActiveOn = (medication: Medication, date: string): boolean => {
    if (!medication.is_active) return false;
    if (medication.start_on && date < medication.start_on) return false;
    if (medication.end_on && date > medication.end_on) return false;
    return true;
};

export type DoseStatus = 'taken' | 'skipped' | 'missed' | 'pending';

export interface DueDose {
    medication: Medication;
    schedule: MedicationSchedule;
    dueAt: Date;
    dueIso: string;
    log: MedicationLog | null;
    status: DoseStatus;
}

const timeParts = (value: string): [number, number] => {
    const [hours, minutes] = value.split(':').map(Number);
    return [Number.isFinite(hours) ? hours : 0, Number.isFinite(minutes) ? minutes : 0];
};

/**
 * Every scheduled dose for a day, with its log attached and a derived status.
 *
 * "Missed" exists only here: it is a scheduled dose in the past with no log.
 * Storing it would mean writing rows for a future that has not happened and
 * rewriting them as time passes.
 */
export const dueDosesForDate = (
    medications: Medication[],
    schedules: MedicationSchedule[],
    logs: MedicationLog[],
    date: string,
    now: Date = new Date(),
): DueDose[] => {
    const byMedication = new Map(medications.map(medication => [medication.id!, medication]));
    const doses: DueDose[] = [];

    for (const schedule of schedules) {
        const medication = byMedication.get(schedule.medication_id);
        if (!medication || !medicationActiveOn(medication, date)) continue;
        if (!scheduleAppliesOn(schedule, date)) continue;

        const [hours, minutes] = timeParts(schedule.time_of_day);
        const dueAt = new Date(`${date}T00:00:00`);
        dueAt.setHours(hours, minutes, 0, 0);
        const dueIso = dueAt.toISOString();

        const log = logs.find(
            entry =>
                entry.schedule_id === schedule.id
                && entry.scheduled_for != null
                && new Date(entry.scheduled_for).getTime() === dueAt.getTime(),
        ) ?? null;

        let status: DoseStatus = 'pending';
        if (log) status = log.status;
        else if (dueAt.getTime() < now.getTime() - 60 * 60 * 1000) status = 'missed';

        doses.push({ medication, schedule, dueAt, dueIso, log, status });
    }

    return doses.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
};

/**
 * Doses recorded without a schedule ("Mark taken now") on `date`.
 *
 * A log's `schedule_id` also becomes null when its schedule is deleted; that
 * log keeps its `scheduled_for` instant and still belongs to the day it was due.
 * Returning both means a recorded dose never vanishes from the day it happened
 * just because there was no recurring time attached to it.
 */
export const unscheduledLogsForDate = (
    logs: MedicationLog[],
    date: string,
): MedicationLog[] =>
    logs
        .filter(log => {
            if (log.schedule_id != null) return false;
            const instant = log.taken_at ?? log.scheduled_for;
            return instant != null && isoDate(new Date(instant)) === date;
        })
        .sort((a, b) =>
            (b.taken_at ?? b.scheduled_for ?? '').localeCompare(a.taken_at ?? a.scheduled_for ?? ''));

export const ADHERENCE_WINDOW_DAYS = 30;

/** Taken / (taken + skipped + missed) over the last `days` days. */
export const adherenceRate = (
    medications: Medication[],
    schedules: MedicationSchedule[],
    logs: MedicationLog[],
    days: number = ADHERENCE_WINDOW_DAYS,
    now: Date = new Date(),
): number | null => {
    let taken = 0;
    let expected = 0;
    for (let offset = 0; offset < days; offset += 1) {
        const day = new Date(now);
        day.setDate(day.getDate() - offset);
        const date = isoDate(day);
        for (const dose of dueDosesForDate(medications, schedules, logs, date, now)) {
            expected += 1;
            if (dose.status === 'taken') taken += 1;
        }
    }
    if (expected === 0) return null;
    return taken / expected;
};
