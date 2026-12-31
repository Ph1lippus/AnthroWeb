import type { DueDose, DoseStatus } from './health';
import type { PainEntry } from '../services/healthService';

/**
 * Turning today's health entries into one score.
 *
 * The Daily Log's ring averages the metrics that were actually recorded, and
 * this follows the same rule: a day with no scheduled doses says nothing about
 * adherence, so it contributes nothing rather than a misleading zero. The
 * curve for each metric is deliberately blunt -- taken is full marks, a
 * deliberate skip is half, a dose that slipped past is none, and pain costs ten
 * points per point of intensity -- because the numbers exist to compare days
 * with each other, not to be clinically precise.
 */

const DOSE_POINTS: Record<DoseStatus, number | null> = {
    taken: 100,
    skipped: 50,
    missed: 0,
    pending: null,
};

/** How well today's doses were handled, or null if none were due or taken. */
export const doseScore = (doses: DueDose[], adHocTaken = 0): number | null => {
    const points = doses
        .map(dose => DOSE_POINTS[dose.status])
        .filter((value): value is number => value != null);
    for (let index = 0; index < adHocTaken; index += 1) points.push(DOSE_POINTS.taken!);
    if (points.length === 0) return null;
    return Math.round(points.reduce((sum, value) => sum + value, 0) / points.length);
};

/** 100 for no pain, 0 at 10/10, or null when nothing was logged today. */
export const painScore = (entries: PainEntry[]): number | null => {
    if (entries.length === 0) return null;
    const worst = Math.max(...entries.map(entry => entry.intensity));
    return Math.max(0, Math.round(100 - worst * 10));
};

/** The ring's number: the mean of whichever of the three metrics exist. */
export const healthScoreFor = (
    doses: DueDose[],
    painToday: PainEntry[],
    adherence: number | null,
    adHocTaken = 0,
): number => {
    const values = [
        doseScore(doses, adHocTaken),
        painScore(painToday),
        adherence == null ? null : Math.round(adherence * 100),
    ].filter((value): value is number => value != null);
    if (values.length === 0) return 0;
    return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
};
