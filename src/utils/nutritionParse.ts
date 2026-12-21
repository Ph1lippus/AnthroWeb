import type { FoodEntry, FoodMeal } from '../services/nutritionService';

/**
 * Parsers for the two things a user actually pastes:
 *
 *   1. A day of food, one line per item, usually produced by an assistant.
 *   2. A one-line macro total for the day.
 *
 * Both are deliberately forgiving. The input arrives from many shapes -- a pipe
 * table, a Markdown table, CSV, TSV, a JSON array, or plain prose-ish lines --
 * and the parser's job is to recover the numbers without asking the user to
 * reformat something that already contains them. Anything it cannot read stays
 * blank rather than guessing, so the preview shows exactly what will be saved.
 */

export interface ParsedFoodRow {
    name: string;
    meal: FoodMeal;
    quantity: number | null;
    unit: string | null;
    calories: number | null;
    protein: number | null;
    carbs: number | null;
    fat: number | null;
    fiber: number | null;
    sugar: number | null;
    sodium: number | null;
}

export interface ParsedMacroTotals {
    calories: number | null;
    protein: number | null;
    carbs: number | null;
    fat: number | null;
    fiber: number | null;
    sugar: number | null;
    sodium: number | null;
}

const MEAL_WORDS: Array<[RegExp, FoodMeal]> = [
    [/^breakfast\b/i, 'breakfast'],
    [/^lunch\b/i, 'lunch'],
    [/^dinner\b/i, 'dinner'],
    [/^snacks?\b/i, 'snack'],
    [/^(water|hydration|drinks?)\b/i, 'water'],
];

const HEADER_ALIASES: Record<keyof Omit<ParsedFoodRow, 'meal'>, string[]> = {
    name: ['name', 'food', 'item', 'food name', 'description'],
    quantity: ['qty', 'quantity', 'amount', 'serving', 'serving size', 'grams'],
    unit: ['unit', 'units'],
    calories: ['kcal', 'calories', 'calorie', 'energy', 'cal'],
    protein: ['protein', 'prot', 'p'],
    carbs: ['carbs', 'carb', 'carbohydrates', 'carbohydrate', 'c'],
    fat: ['fat', 'fats', 'f'],
    fiber: ['fiber', 'fibre', 'fib'],
    sugar: ['sugar', 'sugars'],
    sodium: ['sodium', 'salt', 'na'],
};

// Recognised but not stored. Prevents a "Water" column from being mistaken for
// fibre when a pasted table is parsed positionally/header-mapped.
const IGNORED_HEADER_ALIASES = new Set(['water', 'water ml', 'water (ml)', 'fluid', 'fluids']);

const clean = (value: string): string =>
    value.replace(/\*\*/g, '').replace(/^#+\s*/, '').trim();

const numberFrom = (value: string): number | null => {
    // Strips a unit suffix and thousands separators, tolerates a decimal comma.
    const match = value.replace(/\s/g, '').replace(',', '.').match(/-?\d+(?:\.\d+)?/);
    if (!match) return null;
    const parsed = Number(match[0]);
    return Number.isFinite(parsed) ? parsed : null;
};

const isNumericCell = (value: string): boolean =>
    /^-?\d+(?:[.,]\d+)?\s*(?:[a-zA-Z%]+)?$/.test(value.trim());

const mealFromLine = (line: string): FoodMeal | null => {
    const bare = clean(line.replace(/[:：]$/, '')).trim();
    if (!bare || bare.split(/\s+/).length > 3) return null;
    for (const [pattern, meal] of MEAL_WORDS) {
        if (pattern.test(bare)) return meal;
    }
    return null;
};

const splitCells = (line: string): string[] => {
    if (line.includes('|')) {
        const cells = line.split('|').map(cell => cell.trim());
        // A Markdown row starts and/or ends with a pipe, which leaves empty ends.
        while (cells.length && cells[0] === '') cells.shift();
        while (cells.length && cells[cells.length - 1] === '') cells.pop();
        return cells;
    }
    if (line.includes('\t')) return line.split('\t').map(cell => cell.trim());
    if ((line.match(/,/g) ?? []).length >= 3) return line.split(',').map(cell => cell.trim());
    return line.split(/\s{2,}/).map(cell => cell.trim()).filter(Boolean);
};

const headerMap = (cells: string[]): Partial<Record<keyof Omit<ParsedFoodRow, 'meal'>, number>> | null => {
    const map: Partial<Record<keyof Omit<ParsedFoodRow, 'meal'>, number>> = {};
    let hits = 0;
    cells.forEach((cell, index) => {
        const key = clean(cell).toLowerCase();
        if (!key || IGNORED_HEADER_ALIASES.has(key)) return;
        for (const [field, aliases] of Object.entries(HEADER_ALIASES) as Array<
            [keyof Omit<ParsedFoodRow, 'meal'>, string[]]
        >) {
            if (aliases.includes(key)) {
                map[field] = index;
                hits += 1;
                return;
            }
        }
    });
    return hits >= 2 ? map : null;
};

const fromHeader = (
    cells: string[],
    map: Partial<Record<keyof Omit<ParsedFoodRow, 'meal'>, number>>,
    meal: FoodMeal,
): ParsedFoodRow | null => {
    const at = (field: keyof Omit<ParsedFoodRow, 'meal'>): string | null => {
        const index = map[field];
        return index == null ? null : cells[index] ?? null;
    };
    const name = clean(at('name') ?? '');
    if (!name) return null;
    return {
        name,
        meal,
        quantity: numberFrom(at('quantity') ?? ''),
        unit: at('unit')?.trim() || null,
        calories: numberFrom(at('calories') ?? ''),
        protein: numberFrom(at('protein') ?? ''),
        carbs: numberFrom(at('carbs') ?? ''),
        fat: numberFrom(at('fat') ?? ''),
        fiber: numberFrom(at('fiber') ?? ''),
        sugar: numberFrom(at('sugar') ?? ''),
        sodium: numberFrom(at('sodium') ?? ''),
    };
};

/**
 * Read one headerless line.
 *
 * The numbers at the end are the macros, because that is how every paste order
 * reads: "food, quantity, calories, protein, carbs, fat". The run of trailing
 * numeric cells is mapped from the *end*, so an extra leading number becomes a
 * quantity and the macros stay aligned.
 */
const fromPositional = (cells: string[], meal: FoodMeal): ParsedFoodRow | null => {
    const numericFlags = cells.map(isNumericCell);
    let trailingStart = cells.length;
    while (trailingStart > 0 && numericFlags[trailingStart - 1]) trailingStart -= 1;
    const trailing = cells.slice(trailingStart);
    const leading = cells.slice(0, trailingStart);

    const numbers = trailing.map(cell => numberFrom(cell)).filter((value): value is number => value != null);
    const macros = numbers.slice(-7);
    const extra = numbers.slice(0, Math.max(0, numbers.length - 7));

    let name = leading.map(clean).join(' ').trim();
    let quantity = extra.length ? extra[extra.length - 1] : null;
    let unit: string | null = null;

    // A leading "200 g" is a quantity and a unit, not part of the name.
    const quantityMatch = name.match(/^(.*\S)\s+(\d+(?:[.,]\d+)?)\s*([a-zA-Z]+)$/);
    if (quantityMatch && leading.length > 1) {
        const unitWord = quantityMatch[3].toLowerCase();
        if (['g', 'gram', 'grams', 'kg', 'ml', 'l', 'oz', 'lb', 'lbs', 'cup', 'cups', 'tbsp', 'tsp', 'piece', 'pieces', 'slice', 'slices'].includes(unitWord)) {
            name = quantityMatch[1].trim();
            quantity = numberFrom(quantityMatch[2]);
            unit = unitWord;
        }
    }

    if (!name) return null;

    const [calories, protein, carbs, fat, fiber, sugar, sodium] = macros;
    // Guard: a 5th macro slot is sometimes water (ml), not fibre (g). Fibre above
    // this is implausible; water is commonly 200+.
    const safeFiber = fiber != null && fiber <= 150 ? fiber : null;
    return {
        name,
        meal,
        quantity,
        unit,
        calories: calories ?? null,
        protein: protein ?? null,
        carbs: carbs ?? null,
        fat: fat ?? null,
        fiber: safeFiber,
        sugar: sugar ?? null,
        sodium: sodium ?? null,
    };
};

const fromJsonRow = (row: Record<string, unknown>, fallbackMeal: FoodMeal): ParsedFoodRow | null => {
    const lower = new Map(Object.entries(row).map(([key, value]) => [key.toLowerCase(), value]));
    const pick = (...keys: string[]): unknown => {
        for (const key of keys) if (lower.has(key)) return lower.get(key);
        return undefined;
    };
    const name = String(pick('name', 'food', 'item', 'description') ?? '').trim();
    if (!name) return null;
    const mealValue = String(pick('meal', 'section') ?? '').toLowerCase();
    const meal = (['breakfast', 'lunch', 'dinner', 'snack', 'water'] as FoodMeal[]).find(value => mealValue.startsWith(value)) ?? fallbackMeal;
    const num = (value: unknown): number | null => {
        if (value == null) return null;
        const parsed = Number(String(value).replace(',', '.'));
        return Number.isFinite(parsed) ? parsed : null;
    };
    return {
        name,
        meal,
        quantity: num(pick('quantity', 'qty', 'amount', 'serving')),
        unit: pick('unit') != null ? String(pick('unit')) : null,
        calories: num(pick('calories', 'kcal', 'energy', 'cal')),
        protein: num(pick('protein', 'prot', 'p')),
        carbs: num(pick('carbs', 'carbohydrates', 'carb')),
        fat: num(pick('fat', 'fats')),
        fiber: num(pick('fiber', 'fibre')),
        sugar: num(pick('sugar', 'sugars')),
        sodium: num(pick('sodium', 'salt')),
    };
};

export const parseFoodPaste = (text: string): ParsedFoodRow[] => {
    const source = text.trim();
    if (!source) return [];

    if (source.startsWith('[') || source.startsWith('{')) {
        try {
            const parsed = JSON.parse(source) as unknown;
            const rows = Array.isArray(parsed)
                ? parsed
                : Array.isArray((parsed as { entries?: unknown }).entries)
                    ? (parsed as { entries: unknown[] }).entries
                    : Array.isArray((parsed as { foods?: unknown }).foods)
                        ? (parsed as { foods: unknown[] }).foods
                        : [parsed];
            return rows
                .filter((row): row is Record<string, unknown> => !!row && typeof row === 'object')
                .map(row => fromJsonRow(row, 'snack'))
                .filter((row): row is ParsedFoodRow => row != null);
        } catch {
            // Not JSON after all -- fall through to line parsing.
        }
    }

    const result: ParsedFoodRow[] = [];
    let meal: FoodMeal = 'snack';
    let map: Partial<Record<keyof Omit<ParsedFoodRow, 'meal'>, number>> | null = null;

    for (const rawLine of source.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        // Markdown separator row: |---|---|
        if (/^\|?\s*:?-{2,}/.test(line)) continue;
        if (/^\|?\s*:?-+/.test(line) && line.includes('-')) continue;

        const mealHit = mealFromLine(line);
        if (mealHit) {
            meal = mealHit;
            map = null;
            continue;
        }

        // Simple hydration lines: "Water 250 ml", "250ml water", "water: 500"
        const waterLine = clean(line).match(/^(?:(water|hydration)\s*[:]?\s*-?\s*(\d+(?:[.,]\d+)?)\s*(ml|l)?|(\d+(?:[.,]\d+)?)\s*(ml|l)?\s*(water|hydration))$/i);
        if (waterLine) {
            const amount = numberFrom(waterLine[2] ?? waterLine[4] ?? '');
            const unit = (waterLine[3] ?? waterLine[5] ?? 'ml').toLowerCase();
            const ml = amount == null ? null : (unit === 'l' ? amount * 1000 : amount);
            if (ml != null) {
                result.push({ name: 'Water', meal: 'water', quantity: ml, unit: 'ml', calories: null, protein: null, carbs: null, fat: null, fiber: null, sugar: null, sodium: null });
                continue;
            }
        }

        const cells = splitCells(line);
        if (cells.length === 0) continue;

        const nextMap = headerMap(cells);
        if (nextMap) {
            map = nextMap;
            continue;
        }

        const row = map ? fromHeader(cells, map, meal) : fromPositional(cells, meal);
        if (row) result.push(row);
    }

    return result;
};

const labelled = (text: string, labels: string[]): number | null => {
    for (const label of labels) {
        const pattern = new RegExp(`(?:${label})\\s*[:=\\-]?\\s*(\\d+(?:[.,]\\d+)?)`, 'i');
        const match = text.match(pattern);
        if (match) {
            const value = Number(match[1].replace(',', '.'));
            if (Number.isFinite(value)) return value;
        }
    }
    return null;
};

/**
 * Read a one-line macro total.
 *
 * Prefers labelled numbers ("2400 kcal, 180 g protein"), then falls back to
 * position ("2400 180 220 70") in the order everything prints them: calories,
 * protein, carbs, fat.
 */
export const parseDayTotals = (text: string): ParsedMacroTotals | null => {
    const source = text.trim();
    if (!source) return null;

    const calories = labelled(source, ['kcal', 'calories', 'calorie', 'energy', 'cal']);
    const protein = labelled(source, ['protein', 'prot']);
    const carbs = labelled(source, ['carbs', 'carbohydrates', 'carb']);
    const fat = labelled(source, ['fat']);
    const fiber = labelled(source, ['fiber', 'fibre']);
    const sugar = labelled(source, ['sugar']);
    const sodium = labelled(source, ['sodium', 'salt']);

    if ([calories, protein, carbs, fat].some(value => value != null)) {
        return { calories, protein, carbs, fat, fiber, sugar, sodium };
    }

    const numbers = (source.match(/\d+(?:[.,]\d+)?/g) ?? []).map(value => Number(value.replace(',', '.')));
    if (numbers.length === 0) return null;
    return {
        calories: numbers[0] ?? null,
        protein: numbers[1] ?? null,
        carbs: numbers[2] ?? null,
        fat: numbers[3] ?? null,
        fiber: numbers[4] ?? null,
        sugar: numbers[5] ?? null,
        sodium: numbers[6] ?? null,
    };
};

/** Turn a parsed row into the insert shape, keeping missing macros null. */
export const toFoodEntry = (row: ParsedFoodRow, date: string, index: number): Omit<FoodEntry, 'id' | 'user_id'> => ({
    log_date: date,
    meal: row.meal,
    name: row.name,
    quantity: row.quantity ?? 1,
    unit: row.unit,
    calories: row.calories,
    protein: row.protein,
    carbs: row.carbs,
    fat: row.fat,
    fiber: row.fiber,
    sugar: row.sugar,
    sodium: row.sodium,
    source: 'paste',
    raw_text: null,
    sort_order: index,
});
