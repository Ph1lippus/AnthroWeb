import type { FoodEntry, FoodMeal } from '../services/nutritionService';
import { normalizeUnit, VOLUME_UNIT_ML, volumeToMl } from './nutritionHydration';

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
    /** Explicit hydration in ml; null = derive from quantity + unit. */
    hydration_ml: number | null;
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
    hydration_ml: [
        'hydration', 'hydration ml', 'hydration (ml)', 'fluid ml', 'fluid (ml)',
        'water', 'water ml', 'water (ml)',
    ],
};

// Recognised but not stored: without a unit, "fluids" is ambiguous.
const IGNORED_HEADER_ALIASES = new Set(['fluid', 'fluids']);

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
        hydration_ml: numberFrom(at('hydration_ml') ?? ''),
    };
};

/**
 * Quality nutrients (fibre, sugar, sodium) are strictly labelled.
 *
 * A positional 5th/6th/7th number is far more often a water volume, a serving
 * size or a price than fibre/sugar/sodium, so guessing them silently corrupts
 * the score. They are only read from an explicit header column or a labelled
 * token such as "fiber 6g", "sugar: 12g", "sodium 400mg".
 */
const QUALITY_PATTERNS: Array<{ field: 'fiber' | 'sugar' | 'sodium'; labels: string[] }> = [
    { field: 'fiber', labels: ['fiber', 'fibre'] },
    { field: 'sugar', labels: ['sugar'] },
    { field: 'sodium', labels: ['sodium', 'salt'] },
];

type QualityValues = { fiber: number | null; sugar: number | null; sodium: number | null };

const EMPTY_QUALITY: QualityValues = { fiber: null, sugar: null, sodium: null };

const extractQuality = (text: string): QualityValues & { remaining: string } => {
    const values: QualityValues = { ...EMPTY_QUALITY };
    let remaining = text;
    for (const { field, labels } of QUALITY_PATTERNS) {
        // Label before number ("fiber 5g", "sugar: 12g", "sodium 400mg") or
        // number before label ("30g fiber", "2000mg sodium").
        const labelFirst = new RegExp(
            `(?:^|[|,;\\s]+)(?:${labels.join('|')})\\s*(?:[:=]|\\s+)\\s*(\\d+(?:[.,]\\d+)?)\\s*(?:mg|g)?\\b`,
            'i',
        );
        const numberFirst = new RegExp(
            `(?:^|[|,;\\s]+)(\\d+(?:[.,]\\d+)?)\\s*(?:mg|g)\\s*(?:of\\s+)?(?:${labels.join('|')})\\b`,
            'i',
        );
        const match = remaining.match(numberFirst) ?? remaining.match(labelFirst);
        if (!match || match.index == null) continue;
        values[field] = numberFrom(match[1]);
        remaining = remaining.slice(0, match.index) + remaining.slice(match.index + match[0].length);
    }
    return { ...values, remaining };
};

/**
 * Read one headerless line.
 *
 * At most four positional numbers are read, in the order everything prints
 * them: "calories, protein, carbs, fat". Any earlier numbers are the quantity.
 * Fibre/sugar/sodium must be explicitly labelled on the line (or supplied in a
 * headed table), never inferred from position.
 */
const UNIT_WORDS = new Set([
    ...Object.keys(VOLUME_UNIT_ML),
    'g', 'gram', 'grams', 'kg', 'kilogram', 'kilograms', 'oz', 'ounce', 'ounces',
    'lb', 'lbs', 'piece', 'pieces', 'slice', 'slices', 'serving', 'servings',
]);

const fromPositional = (cells: string[], meal: FoodMeal): ParsedFoodRow | null => {
    // Pull out explicitly labelled quality nutrients from wherever they sit in
    // the line before any positional number is considered.
    const quality: QualityValues = { ...EMPTY_QUALITY };
    const rest: string[] = [];
    for (const cell of cells) {
        const found = extractQuality(cell);
        for (const field of ['fiber', 'sugar', 'sodium'] as const) {
            if (quality[field] == null) quality[field] = found[field];
        }
        const leftover = found.remaining.replace(/\s{2,}/g, ' ').replace(/^[\s|,;]+|[\s|,;]+$/g, '').trim();
        if (leftover) rest.push(leftover);
    }

    // A space-separated line with multiple numbers at the end ("Oats 50 g 190 7 33 3")
    // is split into its name part and its numeric tail so the same rules apply.
    let inlineNumbers: number[] | null = null;
    if (rest.length === 1) {
        const inline = rest[0].match(/^(.*?\S)\s+(\d+(?:[.,]\d+)?(?:\s+\d+(?:[.,]\d+)?)+)$/);
        if (inline) {
            inlineNumbers = inline[2].split(/\s+/).map(numberFrom).filter((v): v is number => v != null);
            rest[0] = inline[1].trim();
        }
    }

    // A separate unit cell ("Milk | 250 | ml | 150 | 8 | 12 | 8") marks the
    // quantity and is not part of the macro run.
    let explicitQuantity: number | null = null;
    let explicitUnit: string | null = null;
    let hasQuantity = false;
    for (let i = 1; i < rest.length; i++) {
        const unitWord = normalizeUnit(rest[i]);
        if (UNIT_WORDS.has(unitWord) && isNumericCell(rest[i - 1])) {
            explicitQuantity = numberFrom(rest[i - 1]);
            explicitUnit = unitWord;
            hasQuantity = true;
            rest.splice(i - 1, 2);
            break;
        }
    }

    let numbers: number[];
    if (inlineNumbers) {
        numbers = inlineNumbers;
    } else {
        const numericFlags = rest.map(isNumericCell);
        let trailingStart = rest.length;
        while (trailingStart > 0 && numericFlags[trailingStart - 1]) trailingStart -= 1;
        numbers = rest.slice(trailingStart).map(numberFrom).filter((value): value is number => value != null);
        rest.length = trailingStart;
    }

    // Once the quantity is known, the macro run starts at the first remaining
    // number. Otherwise the last number before the 4 macros is the quantity.
    const macros = hasQuantity ? numbers.slice(0, 4) : numbers.slice(-4);
    const extra = hasQuantity ? numbers.slice(4) : numbers.slice(0, Math.max(0, numbers.length - 4));

    let name = rest.map(clean).join(' ').trim();
    let quantity = explicitQuantity ?? (extra.length ? extra[extra.length - 1] : null);
    let unit: string | null = explicitUnit;

    // A trailing "200 g" or "250 ml" in the name is a quantity and a unit,
    // not part of the food name -- including single-cell lines like "Milk 250 ml".
    const quantityMatch = name.match(/^(.*\S)\s+(\d+(?:[.,]\d+)?)\s*([a-zA-Z]+(?:\s+[a-zA-Z]+)?)$/);
    if (quantityMatch) {
        const unitWord = normalizeUnit(quantityMatch[3]);
        if (UNIT_WORDS.has(unitWord)) {
            name = quantityMatch[1].trim();
            quantity = numberFrom(quantityMatch[2]);
            unit = unitWord;
        }
    }

    if (!name) return null;

    const [calories, protein, carbs, fat] = macros;
    return {
        name,
        meal,
        quantity,
        unit,
        calories: calories ?? null,
        protein: protein ?? null,
        carbs: carbs ?? null,
        fat: fat ?? null,
        fiber: quality.fiber,
        sugar: quality.sugar,
        sodium: quality.sodium,
        // Derived from the parsed quantity and unit (so 250 ml of milk hydrates).
        hydration_ml: null,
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
        hydration_ml: num(pick('hydration_ml', 'hydration', 'water_ml', 'water')),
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
        // Skip header row
        if (line.toLowerCase().includes('name') && line.toLowerCase().includes('kcal')) continue;

        const mealHit = mealFromLine(line);
        if (mealHit) {
            meal = mealHit;
            map = null;
            continue;
        }

        // Simple hydration lines: "Water 250 ml", "250ml water", "water: 500",
        // "Water | 250 | ml" (the documented pipe form).
        const VOLUME_GROUP = '(ml|l|cl|dl|cups?|glasses?|fl\\.?\\s*oz)?';
        const waterLine = clean(line).match(new RegExp(
            `^(?:(?:water|hydration)\\s*(?:[:|]|\\|\\s*)?\\s*-?\\s*(\\d+(?:[.,]\\d+)?)\\s*(?:\\|\\s*)?${VOLUME_GROUP}` +
            `|(\\d+(?:[.,]\\d+)?)\\s*${VOLUME_GROUP}\\s*(?:water|hydration))$`,
            'i',
        ));
        if (waterLine) {
            const amount = numberFrom(waterLine[1] ?? waterLine[3] ?? '');
            const unit = waterLine[2] ?? waterLine[4] ?? 'ml';
            const ml = volumeToMl(amount, unit);
            if (ml != null) {
                result.push({
                    name: 'Water', meal: 'water', quantity: Math.round(ml), unit: 'ml',
                    calories: null, protein: null, carbs: null, fat: null,
                    fiber: null, sugar: null, sodium: null, hydration_ml: null,
                });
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
        // "protein 150", "protein: 150", "150 g protein", "150p".
        const after = new RegExp(`(?:^|[|,;\\s])(?:${label})\\s*[:=\\-]?\\s*(\\d+(?:[.,]\\d+)?)`, 'i');
        const before = new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*(?:kcal|cal|mg|g)?\\s*(?:of\\s+)?${label}\\b`, 'i');
        const match = text.match(before) ?? text.match(after);
        if (match) return numberFrom(match[1]);
    }
    return null;
};

/**
 * Read a one-line macro total.
 *
 * Prefers labelled numbers ("2400 kcal, 180 g protein", "30g fiber"), then
 * falls back to position ("2400 180 220 70") for the 4 core macros only.
 * Fibre/sugar/sodium are never inferred from position.
 */
export const parseDayTotals = (text: string): ParsedMacroTotals | null => {
    const source = text.trim();
    if (!source) return null;

    const quality = extractQuality(source);
    const unqualified = quality.remaining;

    const calories = labelled(unqualified, ['kcal', 'calories', 'calorie', 'energy', 'cal']);
    const protein = labelled(unqualified, ['protein', 'prot', 'p']);
    const carbs = labelled(unqualified, ['carbs', 'carbohydrates', 'carb', 'c']);
    const fat = labelled(unqualified, ['fat', 'fats', 'f']);

    if ([calories, protein, carbs, fat].some(value => value != null)) {
        return {
            calories, protein, carbs, fat,
            fiber: quality.fiber, sugar: quality.sugar, sodium: quality.sodium,
        };
    }

    const numbers = (unqualified.match(/\d+(?:[.,]\d+)?/g) ?? []).map(value => Number(value.replace(',', '.')));
    if (numbers.length === 0) return null;
    return {
        calories: numbers[0] ?? null,
        protein: numbers[1] ?? null,
        carbs: numbers[2] ?? null,
        fat: numbers[3] ?? null,
        fiber: quality.fiber,
        sugar: quality.sugar,
        sodium: quality.sodium,
    };
};

/** Turn a parsed row into a sparse insert shape: omitted fields stay NULL. */
export const toFoodEntry = (row: ParsedFoodRow, date: string, index: number): Omit<FoodEntry, 'id' | 'user_id'> => {
    const entry: Omit<FoodEntry, 'id' | 'user_id'> = {
        log_date: date,
        meal: row.meal,
        name: row.name,
        quantity: row.quantity ?? 1,
        source: 'paste',
        sort_order: index,
    };
    const optional = {
        unit: row.unit,
        calories: row.calories,
        protein: row.protein,
        carbs: row.carbs,
        fat: row.fat,
        fiber: row.fiber,
        sugar: row.sugar,
        sodium: row.sodium,
        hydration_ml: row.hydration_ml,
    } as const;
    for (const [key, value] of Object.entries(optional)) {
        if (value != null) (entry as Record<string, unknown>)[key] = value;
    }
    return entry;
};
