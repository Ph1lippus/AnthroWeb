/**
 * Hydration math shared by the food log, the daily-log sync, and the paste
 * parser.
 *
 * Milk, juice, tea, coffee and other drinks contribute to fluid intake the same
 * way water does: 1 ml of drink is 1 ml of fluid (milk is ~87% water and its
 * electrolytes/protein slow emptying rather than causing a net fluid loss).
 *
 * Nothing is guessed from food names or gram weights. An entry counts
 * automatically when it carries a volume unit (ml, l, cup, glass, fl oz, ...),
 * and `hydration_ml` lets the user state the exact number (including 0 to
 * exclude) when a drink was logged in grams or by serving. A null
 * `hydration_ml` means "derive automatically", not zero.
 */
import type { FoodEntry } from '../services/nutritionService';

export const VOLUME_UNIT_ML: Record<string, number> = {
    ml: 1,
    millilitre: 1, millilitres: 1, milliliter: 1, milliliters: 1,
    cl: 10, centilitre: 10, centilitres: 10, centiliter: 10, centiliters: 10,
    dl: 100, decilitre: 100, decilitres: 100, deciliter: 100, deciliters: 100,
    l: 1000, litre: 1000, litres: 1000, liter: 1000, liters: 1000,
    cup: 240, cups: 240,
    glass: 250, glasses: 250,
    'fl oz': 29.5735, 'fluid oz': 29.5735, 'fluid ounce': 29.5735, 'fluid ounces': 29.5735,
    floz: 29.5735,
    tbsp: 14.7868, tablespoon: 14.7868, tablespoons: 14.7868,
    tsp: 4.9289, teaspoon: 4.9289, teaspoons: 4.9289,
};

export const normalizeUnit = (unit: string | null | undefined): string =>
    (unit ?? '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/\bfl\.\s*oz\b/, 'fl oz').replace(/\.$/, '');

/** Convert a quantity + volume unit into ml, or null when the unit is not a volume. */
export const volumeToMl = (
    quantity: number | null | undefined,
    unit: string | null | undefined,
): number | null => {
    const mlPer = VOLUME_UNIT_ML[normalizeUnit(unit)];
    if (mlPer == null) return null;
    const amount = Number(quantity);
    if (!Number.isFinite(amount) || amount <= 0) return null;
    return amount * mlPer;
};

export type HydrationEntry = Pick<FoodEntry, 'meal' | 'quantity' | 'unit' | 'hydration_ml'>;

/**
 * One entry's fluid contribution in ml.
 *
 * An explicit `hydration_ml` always wins (0 means "does not hydrate").
 * Otherwise a volume unit derives the ml; water/hydration rows with no unit
 * keep their historic fallback of treating the quantity as ml.
 */
export const hydrationForEntry = (entry: HydrationEntry): number => {
    const explicit = entry.hydration_ml == null ? null : Number(entry.hydration_ml);
    if (explicit != null && Number.isFinite(explicit)) return Math.max(0, explicit);
    const derived = volumeToMl(entry.quantity, entry.unit);
    if (derived != null) return Math.round(derived * 10) / 10;
    if (entry.meal === 'water' && !normalizeUnit(entry.unit)) {
        const amount = Number(entry.quantity);
        return Number.isFinite(amount) && amount > 0 ? amount : 0;
    }
    return 0;
};

/** Total fluid intake for a day's entries, in ml. */
export const hydrationTotal = (entries: HydrationEntry[]): number =>
    Math.round(entries.reduce((sum, entry) => sum + hydrationForEntry(entry), 0));
