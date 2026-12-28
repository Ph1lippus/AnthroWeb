import type { FoodMeal } from '../services/nutritionService';

/** The editable shape of one food entry in the Add / Edit food form. */
export type EntryDraft = {
    meal: FoodMeal;
    name: string;
    quantity: string;
    unit: string;
    calories: string;
    protein: string;
    carbs: string;
    fat: string;
    fiber: string;
    sugar: string;
    sodium: string;
    hydration_ml: string;
};

export type NutrientFieldKey =
    | 'calories' | 'protein' | 'carbs' | 'fat' | 'fiber' | 'sugar' | 'sodium';

export const NUTRIENT_FIELDS: Array<{ key: NutrientFieldKey; label: string; hint: string }> = [
    { key: 'calories', label: 'Calories', hint: 'kcal · optional' },
    { key: 'protein', label: 'Protein', hint: 'g · optional' },
    { key: 'carbs', label: 'Carbs', hint: 'g · optional' },
    { key: 'fat', label: 'Fat', hint: 'g · optional' },
    { key: 'fiber', label: 'Fibre', hint: 'g · optional' },
    { key: 'sugar', label: 'Sugar', hint: 'g · optional' },
    { key: 'sodium', label: 'Sodium', hint: 'mg · optional' },
];

/** Numbers in the nutrition tables are numeric(10,2), so two decimals is the
 * precision every form can actually store. */
export const round2 = (value: number): number => Math.round(value * 100) / 100;

/**
 * Validate a decimal input while the user is still typing. A trailing "." is
 * kept so "16." can become "16.7" instead of being coerced back to "16" and
 * swallowing the dot. Commas are accepted as a decimal separator and normalised
 * to a dot. Returns null for anything else so callers keep the last valid text.
 */
export const decimalInput = (value: string): string | null => {
    const normalized = value.replace(',', '.');
    return /^\d*(?:\.\d{0,2})?$/.test(normalized) ? normalized : null;
};

export const num = (value: string): number | null => {
    if (!value.trim()) return null;
    const parsed = Number(value.replace(',', '.'));
    return Number.isFinite(parsed) ? round2(parsed) : null;
};

export const str = (value: number | null | undefined): string =>
    value == null ? '' : String(value);

export const fmt = (value: number, digits = 0): string =>
    value.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: 0 });

/** Inserts omit unknown optional columns rather than writing explicit nulls. */
export const withoutNulls = <T extends object>(row: T): T =>
    Object.fromEntries(Object.entries(row).filter(([, value]) => value != null)) as T;
