/**
 * What the morning/evening chart's tooltip is allowed to say.
 *
 * Recharts builds one payload row per series, including the two hidden `Area`
 * helpers that shade the band between the ratings. Those helpers are a drawing
 * device, not measurements, so they must never reach the tooltip -- and they did,
 * which is how one day produced four rows all labelled "Evening rating".
 *
 * Pulled out of the component and kept free of React so a verify script can run
 * the exact function the chart uses. The filter is on `dataKey`, not on `name`:
 * `name` is whatever display string a series was given, while `dataKey` is the
 * field it is actually plotting.
 */

export interface MoodBandTooltipEntry {
    dataKey?: string | number;
    value?: number | string | ReadonlyArray<number | string> | null;
    name?: string;
}

export interface MoodBandTooltipRow {
    key: 'morning' | 'evening';
    label: string;
    value: number | null;
    color: string;
}

export interface MoodBandTooltipData {
    rows: MoodBandTooltipRow[];
    /** Evening minus morning, only when both halves were rated. */
    delta: number | null;
}

const MORNING_COLOR = 'var(--chart-blue)';
const EVENING_COLOR = 'var(--chart-pink)';

const asRating = (raw: MoodBandTooltipEntry['value']): number | null => {
    if (raw == null) return null;
    const value = typeof raw === 'number'
        ? raw
        : Array.isArray(raw)
            ? Number(raw[0])
            : Number(raw);
    if (!Number.isFinite(value) || value < 1 || value > 10) return null;
    return value;
};

const ratingFor = (
    payload: readonly MoodBandTooltipEntry[] | undefined,
    dataKey: 'morningMood' | 'eveningMood',
): number | null => {
    const entry = payload?.find(row => row.dataKey === dataKey);
    return entry ? asRating(entry.value) : null;
};

export const moodBandTooltip = (
    payload: readonly MoodBandTooltipEntry[] | undefined,
): MoodBandTooltipData => {
    const morning = ratingFor(payload, 'morningMood');
    const evening = ratingFor(payload, 'eveningMood');
    return {
        rows: [
            { key: 'morning', label: 'Morning', value: morning, color: MORNING_COLOR },
            { key: 'evening', label: 'Evening', value: evening, color: EVENING_COLOR },
        ],
        delta: morning !== null && evening !== null ? evening - morning : null,
    };
};

/** One rating as the tooltip spells it. */
export const moodBandRating = (value: number | null): string =>
    value === null ? 'not rated' : `${Math.round(value * 10) / 10}/10`;

/** The day's swing, signed, or the reason it cannot be stated. */
export const moodBandDelta = (delta: number | null): string => {
    if (delta === null) return 'needs both ratings';
    if (delta === 0) return 'even all day';
    const sign = delta > 0 ? '+' : '−';
    return `${sign}${Math.abs(Math.round(delta * 10) / 10)} evening vs morning`;
};
