import type { FoodEntry, FoodMeal } from '../services/nutritionService';
import { hydrationForEntry } from './nutritionHydration';

/**
 * The plain-text shape used by the "Copy day" button on the nutrition page.
 *
 * It is deliberately the format `parseFoodPaste` reads back: meal headings, a
 * pipe-table header after each heading, then one row per food with every stored
 * nutrient and its effective hydration. The clipboard is therefore readable in
 * a note or chat and round-trips through "Paste a day" without losing meals,
 * units, quality macros or hydration.
 *
 * There is no title or totals line on purpose: any other line is parsed as a
 * food row, so decoration would come back as a phantom entry.
 */
const MEAL_ORDER: Array<[FoodMeal, string]> = [
    ['breakfast', 'Breakfast'],
    ['lunch', 'Lunch'],
    ['dinner', 'Dinner'],
    ['snack', 'Snacks'],
    ['water', 'Hydration'],
];

const HEADER = 'Name | Qty | Unit | kcal | protein | carbs | fat | fiber | sugar | sodium | hydration';

/** Plain dot decimals, no thousands separator (the paste parser misreads "1,234.5"). */
const cellNumber = (value: number | null | undefined): string =>
    value == null || !Number.isFinite(value) ? '' : String(Math.round(value * 100) / 100);

const cellText = (value: string | null | undefined): string =>
    (value ?? '').replace(/\s+/g, ' ').replace(/\|/g, '/').trim();

export const formatNutritionDayForCopy = (entries: FoodEntry[]): string => {
    const blocks: string[] = [];
    for (const [meal, label] of MEAL_ORDER) {
        const rows = entries.filter(entry => entry.meal === meal);
        if (!rows.length) continue;
        const lines = [label, HEADER];
        for (const entry of rows) {
            const hydration = hydrationForEntry(entry);
            // An explicit 0 means "logged a volume that does not hydrate", so it
            // has to survive the round-trip; an ordinary 0 stays blank and is
            // derived again from the quantity and unit on paste.
            const hydrationCell = hydration > 0 || entry.hydration_ml === 0
                ? cellNumber(Math.round(hydration * 10) / 10)
                : '';
            lines.push([
                cellText(entry.name),
                cellNumber(entry.quantity),
                cellText(entry.unit),
                cellNumber(entry.calories),
                cellNumber(entry.protein),
                cellNumber(entry.carbs),
                cellNumber(entry.fat),
                cellNumber(entry.fiber),
                cellNumber(entry.sugar),
                cellNumber(entry.sodium),
                hydrationCell,
            ].join(' | '));
        }
        blocks.push(lines.join('\n'));
    }
    return blocks.join('\n\n');
};
