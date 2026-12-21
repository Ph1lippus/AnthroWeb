/**
 * Wellbeing readings: the seven 1-10 factors, three times a day.
 *
 * Wellbeing used to be one day-level set of six columns on `daily_logs`. The
 * journal now asks those six questions plus mood in the morning, the afternoon
 * and the evening -- the same rhythm as the old mood pair -- so the readings live
 * in one JSON object keyed by slot (migration 0051).
 *
 * Mood is the seventh factor rather than a separate model. The legacy
 * `morning_mood` / `midday_mood` / `evening_mood` columns remain as a mirror:
 * they are read here when a row predates the fusion, and they are written beside
 * the fused object so the rest of the app can keep reading mood through
 * `utils/moodSeries`.
 *
 * This module is the only place that knows that shape. The journal writes it,
 * the daily log reads it back, and the export flattens it. Keeping the reading,
 * the fallback for pre-0051 days, and the oriented index in one file is what
 * stops those three views from disagreeing about a number.
 */
import { moodColor, moodLabel, moodTone } from './moodSeries';
import type { MoodBearing } from './moodSeries';

export type WellbeingFactorKey =
    | 'mood'
    | 'anxiety'
    | 'stress'
    | 'energy'
    | 'focus'
    | 'irritability'
    | 'loneliness';

export type WellbeingSlot = 'morning' | 'afternoon' | 'evening';

export interface WellbeingFactor {
    key: WellbeingFactorKey;
    label: string;
    /**
     * Whether a high number is good or bad.
     *
     * Anxiety, stress, irritability and loneliness are high when things are
     * hard. Mood, energy and focus are high when things are good. The index below
     * flips the negative four so a single 1-10 summary can be compared across
     * slots without "high" meaning opposite things in one column.
     */
    higherIsBetter: boolean;
    hint: string;
}

export const WELLBEING_FACTORS: readonly WellbeingFactor[] = [
    { key: 'mood', label: 'Mood', higherIsBetter: true, hint: 'higher means a better mood' },
    { key: 'anxiety', label: 'Anxiety', higherIsBetter: false, hint: 'higher means more anxious' },
    { key: 'stress', label: 'Stress', higherIsBetter: false, hint: 'higher means more stressed' },
    { key: 'energy', label: 'Energy', higherIsBetter: true, hint: 'higher means more energy' },
    { key: 'focus', label: 'Focus', higherIsBetter: true, hint: 'higher means more focused' },
    { key: 'irritability', label: 'Irritability', higherIsBetter: false, hint: 'higher means more irritable' },
    { key: 'loneliness', label: 'Loneliness', higherIsBetter: false, hint: 'higher means lonelier' },
];

export const WELLBEING_SLOTS: readonly { key: WellbeingSlot; label: string; short: string }[] = [
    { key: 'morning', label: 'Morning', short: 'AM' },
    { key: 'afternoon', label: 'Afternoon', short: 'PM' },
    { key: 'evening', label: 'Evening', short: 'EVE' },
];

export const WELLBEING_MIN = 1;
export const WELLBEING_MAX = 10;

export type WellbeingReading = Partial<Record<WellbeingFactorKey, number | null>>;
export type WellbeingReadings = Partial<Record<WellbeingSlot, WellbeingReading>>;

/**
 * The parts of a daily log row this module needs.
 *
 * The six day-level fields are the pre-0051 columns. They stay in the interface
 * because a row written before the JSON column existed still carries them, and
 * the fallback below is what keeps those days from reading as empty.
 */
export interface WellbeingBearing extends MoodBearing {
    wellbeing_readings?: WellbeingReadings | null;
    anxiety?: number | null;
    stress?: number | null;
    energy?: number | null;
    focus?: number | null;
    irritability?: number | null;
    loneliness?: number | null;
}

const valid = (value: unknown): number | null => {
    const number = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(number)) return null;
    if (number < WELLBEING_MIN || number > WELLBEING_MAX) return null;
    return Math.round(number);
};

/** Drop unknown keys, out-of-range values and non-numbers from one slot. */
const sanitizeReading = (raw: unknown): WellbeingReading => {
    const reading: WellbeingReading = {};
    if (!raw || typeof raw !== 'object') return reading;
    for (const factor of WELLBEING_FACTORS) {
        const value = valid((raw as Record<string, unknown>)[factor.key]);
        if (value !== null) reading[factor.key] = value;
    }
    return reading;
};

const isEmpty = (reading: WellbeingReading): boolean => Object.keys(reading).length === 0;

/**
 * A row's three readings, with the legacy columns folded in.
 *
 * The six pre-0051 factors were a single reading for the whole day. They are
 * shown as the evening reading, because that is the point in the day when a
 * day-level judgement is actually made. That fold only happens when the row has
 * no per-slot readings at all: once a day has been rated in the new shape, its
 * older whole-day values are superseded, and mixing the two eras would show a
 * stale evening beside a fresh morning.
 *
 * Mood is folded differently because its legacy columns were already per-slot.
 * `morning_mood` belongs to the morning, `midday_mood` to the afternoon (the
 * fused model calls that slot afternoon), and `evening_mood` to the evening. Each
 * value only fills a slot whose fused reading does not already carry mood, so a
 * row that has been opened in the journal keeps its newer value.
 *
 * The fold happens on read rather than in SQL because the vault seals these
 * fields when it is armed, leaving the clear columns null.
 */
export const readingsFromLog = (log: WellbeingBearing | null | undefined): WellbeingReadings => {
    const readings: WellbeingReadings = {};

    const stored = log?.wellbeing_readings;
    if (stored && typeof stored === 'object') {
        for (const slot of WELLBEING_SLOTS) {
            const reading = sanitizeReading((stored as Record<string, unknown>)[slot.key]);
            if (!isEmpty(reading)) readings[slot.key] = reading;
        }
    }

    if (!hasWellbeing(readings)) {
        const legacy: WellbeingReading = {};
        for (const factor of WELLBEING_FACTORS) {
            // Mood has its own per-slot columns below; it was never one of the
            // six day-level values and must not be folded into the evening.
            if (factor.key === 'mood') continue;
            const value = valid(log?.[factor.key]);
            if (value !== null) legacy[factor.key] = value;
        }
        if (!isEmpty(legacy)) readings.evening = legacy;
    }

    const legacyMood: Array<{ slot: WellbeingSlot; value: unknown }> = [
        { slot: 'morning', value: log?.morning_mood },
        { slot: 'afternoon', value: log?.midday_mood },
        { slot: 'evening', value: log?.evening_mood },
    ];
    for (const { slot, value } of legacyMood) {
        const mood = valid(value);
        if (mood === null || readings[slot]?.mood != null) continue;
        readings[slot] = { ...(readings[slot] ?? {}), mood };
    }

    return readings;
};

/**
 * The legacy mood columns for a fused set of readings.
 *
 * The journal writes mood into `wellbeing_readings` and mirrors it into the
 * three columns here. Keeping the projection in one function is what stops the
 * two representations drifting: a slot cleared in the editor has to clear its
 * mirror too, or `readingsFromLog` would fold the old value straight back in on
 * the next load.
 */
export const moodColumnsFromReadings = (readings: WellbeingReadings | null | undefined): {
    morning_mood: number | null;
    midday_mood: number | null;
    evening_mood: number | null;
} => ({
    morning_mood: valid(readings?.morning?.mood),
    midday_mood: valid(readings?.afternoon?.mood),
    evening_mood: valid(readings?.evening?.mood),
});

export const readingFor = (
    log: WellbeingBearing | null | undefined,
    slot: WellbeingSlot,
): WellbeingReading => readingsFromLog(log)[slot] ?? {};

export const wellbeingValue = (
    log: WellbeingBearing | null | undefined,
    slot: WellbeingSlot,
    factor: WellbeingFactorKey,
): number | null => readingFor(log, slot)[factor] ?? null;

export const hasWellbeing = (readings: WellbeingReadings | null | undefined): boolean =>
    Boolean(readings && WELLBEING_SLOTS.some(slot => {
        const reading = readings[slot.key];
        return reading != null && !isEmpty(reading);
    }));

/**
 * One set of seven answers as a 1-10 index, or null when none were given.
 *
 * The four negative factors are inverted (`11 - value`) before averaging. An
 * index is only useful if a bigger number means a better day in every slot, and
 * averaging a raw 8 for anxiety with a raw 8 for energy would report a tense but
 * alert day as "average". Missing factors are left out rather than treated as a
 * midpoint, for the same reason mood averages only the readings that exist.
 */
export const readingIndex = (reading: WellbeingReading | null | undefined): number | null => {
    if (!reading) return null;
    const values: number[] = [];
    for (const factor of WELLBEING_FACTORS) {
        const value = valid(reading[factor.key]);
        if (value === null) continue;
        values.push(factor.higherIsBetter ? value : WELLBEING_MAX + WELLBEING_MIN - value);
    }
    if (values.length === 0) return null;
    return values.reduce((sum, value) => sum + value, 0) / values.length;
};

export const slotIndex = (
    log: WellbeingBearing | null | undefined,
    slot: WellbeingSlot,
): number | null => readingIndex(readingFor(log, slot));

/** The day's mean across the slots that were rated. */
export const meanWellbeing = (log: WellbeingBearing | null | undefined): number | null => {
    const values = WELLBEING_SLOTS
        .map(slot => slotIndex(log, slot.key))
        .filter((value): value is number => value !== null);
    if (values.length === 0) return null;
    return values.reduce((sum, value) => sum + value, 0) / values.length;
};

/**
 * The colour a factor's own value should carry.
 *
 * A high anxiety score is bad, so the scale fills red; a high energy score is
 * good, so it fills green. The orientation is the factor's, not the index's,
 * which is why this cannot just call `moodColor(value)` directly.
 */
export const factorColor = (factor: WellbeingFactorKey, value: number | null | undefined): string => {
    const definition = WELLBEING_FACTORS.find(entry => entry.key === factor);
    const number = valid(value);
    if (number === null || !definition) return 'var(--chart-axis)';
    return moodColor(definition.higherIsBetter ? number : WELLBEING_MAX + WELLBEING_MIN - number);
};

/** The same green/amber/red bands as mood, applied to a slot index. */
export const wellbeingTone = (value: number | null | undefined): 'low' | 'mid' | 'high' | null =>
    value == null ? null : moodTone(value);

export const wellbeingColor = (value: number | null | undefined): string => moodColor(value);

export const wellbeingLabel = (value: number | null | undefined): string =>
    value == null ? 'not rated' : moodLabel(value);

/** A compact list of the factors that were actually filled in. */
export const readingSummary = (reading: WellbeingReading | null | undefined): string => {
    const parts = WELLBEING_FACTORS
        .map(factor => {
            const value = valid(reading?.[factor.key]);
            return value === null ? null : `${factor.label} ${value}`;
        })
        .filter((part): part is string => part !== null);
    return parts.length > 0 ? parts.join(' · ') : 'not rated';
};

/** One slot's summary, for a tooltip on the daily log. */
export const slotSummary = (
    log: WellbeingBearing | null | undefined,
    slot: WellbeingSlot,
): string => {
    const label = WELLBEING_SLOTS.find(entry => entry.key === slot)?.label ?? slot;
    return `${label}: ${readingSummary(readingFor(log, slot))}`;
};

/**
 * A copy of the readings with one factor changed. A cleared value removes the
 * key, and an emptied slot removes the slot, so `hasWellbeing` stays honest and
 * the stored object does not accumulate `{ morning: {} }` shells.
 */
export const withWellbeingValue = (
    readings: WellbeingReadings,
    slot: WellbeingSlot,
    factor: WellbeingFactorKey,
    value: number | null,
): WellbeingReadings => {
    const next: WellbeingReadings = { ...readings };
    const reading: WellbeingReading = { ...(next[slot] ?? {}) };
    const nextValue = valid(value);

    if (nextValue === null) delete reading[factor];
    else reading[factor] = nextValue;

    if (isEmpty(reading)) delete next[slot];
    else next[slot] = reading;

    return next;
};
