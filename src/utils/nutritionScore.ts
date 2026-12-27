import { calculateMetricScore } from './dailyScoring';
import type { ActiveGoals, MetricScore } from './dailyScoring';
import { hydrationForEntry } from './nutritionHydration';
import type { FoodEntry, NutritionTotals } from '../services/nutritionService';

/**
 * Scoring the food log.
 *
 * The Daily Log already scores the four macros it asks for, against the goals
 * that apply to the day. This reuses that exact function rather than a second,
 * slightly different calorie curve -- a day should not score 84 on one page and
 * 88 on another for the same numbers. The three extras the food log can record
 * but the Daily Log has no input for (fibre, sugar, sodium) are scored here
 * against the usual public-health reference points, so the ring can say
 * something about the whole entry rather than only its first four columns.
 */

export type NutritionMetricKey =
    | 'calories'
    | 'protein'
    | 'carbs'
    | 'fat'
    | 'hydration'
    | 'fiber'
    | 'sugar'
    | 'sodium';

export interface NutritionMetric {
    key: NutritionMetricKey;
    label: string;
    unit: string;
    /** Null when no entry in the day carries this column. */
    value: number | null;
    target: number | null;
    score: MetricScore;
    /** Decimal places used when the value is printed. */
    digits: number;
}

const FIBER_TARGET = 30;
const SUGAR_LIMIT = 50;
const SODIUM_LIMIT = 2300;

const DEFAULT_NUTRITION: ActiveGoals['nutrition'] = {
    calories: 2000,
    protein: 150,
    carbs: 200,
    fat: 65,
    water: 2500,
};

/** Fill the blanks so a missing goal still produces a meaningful comparison. */
const withDefaults = (goals: ActiveGoals | null): ActiveGoals => ({
    nutrition: {
        calories: goals?.nutrition.calories ?? DEFAULT_NUTRITION.calories,
        protein: goals?.nutrition.protein ?? DEFAULT_NUTRITION.protein,
        carbs: goals?.nutrition.carbs ?? DEFAULT_NUTRITION.carbs,
        fat: goals?.nutrition.fat ?? DEFAULT_NUTRITION.fat,
        water: goals?.nutrition.water ?? DEFAULT_NUTRITION.water,
    },
    sleep: goals?.sleep ?? { hours: null, wake_time: null, bedtime: null },
    activity: goals?.activity,
});

/** A minimum to reach: more is better, and the target is worth full marks. */
const minimumScore = (value: number, target: number): number => {
    if (value >= target) return 100;
    return Math.max(0, Math.round((value / target) * 100));
};

/** A ceiling to stay under: the limit is worth full marks, twice it is zero. */
const limitScore = (value: number, limit: number): number => {
    if (value <= limit) return 100;
    if (value >= limit * 2) return 0;
    return Math.max(0, Math.round(100 - ((value - limit) / limit) * 100));
};

type EntryNutrientKey = Exclude<NutritionMetricKey, 'hydration'>;

const present = (entries: FoodEntry[], key: EntryNutrientKey): boolean =>
    entries.some(entry => entry[key] != null);

/**
 * Every metric the food log can score, with the day's numbers filled in.
 *
 * `logged` follows the entry data, not the total: a food row with no sugar
 * column means sugar is unknown for the day, and an unknown macro should be
 * absent from the ring rather than counted as a perfect zero.
 */
export const nutritionMetricsFor = (
    totals: NutritionTotals,
    entries: FoodEntry[],
    goals: ActiveGoals | null,
): NutritionMetric[] => {
    const resolved = withDefaults(goals);

    const macro = (
        key: 'calories' | 'protein' | 'carbs' | 'fat',
        label: string,
        unit: string,
        digits: number,
    ): NutritionMetric => {
        const logged = present(entries, key);
        const value = totals[key];
        const scored = calculateMetricScore(key, String(value), { active_goals: resolved });
        return {
            key,
            label,
            unit,
            value: logged ? value : null,
            target: resolved.nutrition[key],
            score: logged ? { score: scored.score, logged: true } : { score: 0, logged: false },
            digits,
        };
    };

    const extra = (
        key: 'fiber' | 'sugar' | 'sodium',
        label: string,
        unit: string,
        digits: number,
        target: number,
        scorer: (value: number, target: number) => number,
    ): NutritionMetric => {
        const logged = present(entries, key);
        const value = totals[key];
        return {
            key,
            label,
            unit,
            value: logged ? value : null,
            target,
            score: logged ? { score: scorer(value, target), logged: true } : { score: 0, logged: false },
            digits,
        };
    };

    // Hydration is inferred from water and any volume-logged drink, so it counts
    // as logged only when at least one entry actually contributed fluid.
    const hydrationLogged = entries.some(entry => hydrationForEntry(entry) > 0);
    const hydration = totals.hydration;
    const hydrationScore = calculateMetricScore('water', String(hydration), { active_goals: resolved });

    return [
        macro('calories', 'Calories', 'kcal', 0),
        macro('protein', 'Protein', 'g', 0),
        macro('carbs', 'Carbs', 'g', 0),
        macro('fat', 'Fat', 'g', 0),
        {
            key: 'hydration',
            label: 'Hydration',
            unit: 'ml',
            value: hydrationLogged ? hydration : null,
            target: resolved.nutrition.water,
            score: hydrationLogged
                ? { score: hydrationScore.score, logged: true }
                : { score: 0, logged: false },
            digits: 0,
        },
        extra('fiber', 'Fibre', 'g', 0, FIBER_TARGET, minimumScore),
        extra('sugar', 'Sugar', 'g', 0, SUGAR_LIMIT, limitScore),
        extra('sodium', 'Sodium', 'mg', 0, SODIUM_LIMIT, limitScore),
    ];
};

/** The mean of the metrics that were actually recorded, or 0 for an empty day. */
export const nutritionScoreFor = (metrics: NutritionMetric[]): number => {
    const scored = metrics.filter(metric => metric.score.logged);
    if (scored.length === 0) return 0;
    return Math.round(scored.reduce((sum, metric) => sum + metric.score.score, 0) / scored.length);
};

export const NUTRITION_CORE_KEYS: NutritionMetricKey[] = [
    'calories', 'protein', 'carbs', 'fat', 'hydration',
];
export const NUTRITION_QUALITY_KEYS: NutritionMetricKey[] = ['fiber', 'sugar', 'sodium'];
