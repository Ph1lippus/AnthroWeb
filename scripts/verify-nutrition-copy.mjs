/**
 * "Copy day" on the nutrition page.
 *
 * The copied text has to be readable on its own and round-trip through the
 * app's "Paste a day" parser: every meal, name, quantity, unit, nutrient and
 * hydration value must survive without creating phantom rows.
 */
import { register } from 'node:module';

register('./resolve-ts-extensions.mjs', import.meta.url);

const { formatNutritionDayForCopy } = await import('../src/utils/nutritionCopy.ts');
const { parseFoodPaste, toFoodEntry } = await import('../src/utils/nutritionParse.ts');
const { hydrationForEntry, hydrationTotal } = await import('../src/utils/nutritionHydration.ts');

let pass = 0, fail = 0;
const check = (name, cond, detail = '') => {
    if (cond) { pass++; console.log(`  ok   ${name}`); }
    else { fail++; console.log(` FAIL  ${name}${detail ? ` -> ${detail}` : ''}`); }
};

const entry = (over = {}) => ({
    meal: 'breakfast', name: 'Oats', quantity: 80, unit: 'g',
    calories: 300, protein: 12, carbs: 55, fat: 6,
    fiber: 5, sugar: 2, sodium: 4,
    hydration_ml: null,
    ...over,
});

const day = [
    entry(),
    entry({ meal: 'lunch', name: 'Chicken | rice', quantity: 1.5, unit: 'serving',
        calories: 620.25, protein: 48, carbs: 70, fat: 14, fiber: 3, sugar: 1, sodium: 800 }),
    entry({ meal: 'dinner', name: 'Milk', quantity: 250, unit: 'ml',
        calories: 120, protein: 8, carbs: 12, fat: 4, fiber: null, sugar: 12, sodium: 100 }),
    entry({ meal: 'snack', name: 'Coffee (excluded)', quantity: 200, unit: 'ml',
        calories: 0, protein: null, carbs: null, fat: null, fiber: null, sugar: null, sodium: null,
        hydration_ml: 0 }),
    entry({ meal: 'water', name: 'Water', quantity: 500, unit: 'ml',
        calories: null, protein: null, carbs: null, fat: null, fiber: null, sugar: null, sodium: null }),
];

console.log('\n== copy format ==');
const text = formatNutritionDayForCopy(day);
check('no title or totals line', !text.includes('Nutrition —') && !text.includes('Total'));
check('groups by meal heading', ['Breakfast', 'Lunch', 'Dinner', 'Snacks', 'Hydration']
    .every(label => text.includes(label)));
check('escapes pipe in food names', text.includes('Chicken / rice') && !text.includes('Chicken | rice'));
check('uses dot decimals without thousands separators', text.includes('620.25') && !text.includes('1,234'));
check('empty day copies to an empty string', formatNutritionDayForCopy([]) === '');

console.log('\n== round-trip through parseFoodPaste ==');
const parsed = parseFoodPaste(text);
check('one parsed row per entry, no phantom rows', parsed.length === day.length, String(parsed.length));
check('meals preserved in order', parsed.map(row => row.meal).join(',') === day.map(row => row.meal).join(','),
    parsed.map(row => row.meal).join(','));
check('names preserved (with escaped pipe)',
    parsed.map(row => row.name).join(',') === day.map(row => row.name.replace('|', '/')).join(','),
    parsed.map(row => row.name).join(','));

for (const [index, original] of day.entries()) {
    const row = parsed[index];
    check(`row ${index} quantity, unit and macros match`,
        row.quantity === original.quantity && row.unit === original.unit
        && row.calories === original.calories && row.protein === original.protein
        && row.carbs === original.carbs && row.fat === original.fat
        && row.fiber === original.fiber && row.sugar === original.sugar
        && row.sodium === original.sodium,
        JSON.stringify(row));
}

const rehydrated = parsed.map((row, index) => toFoodEntry(row, '2026-12-31', index));
check('hydration total survives the round-trip',
    hydrationTotal(rehydrated) === hydrationTotal(day),
    `${hydrationTotal(rehydrated)} vs ${hydrationTotal(day)}`);
check('explicit hydration 0 stays excluded',
    hydrationForEntry(rehydrated[3]) === 0, String(rehydrated[3].hydration_ml));
check('volume-derived hydration stays explicit',
    rehydrated[2].hydration_ml === 250 && rehydrated[4].hydration_ml === 500,
    `${rehydrated[2].hydration_ml} / ${rehydrated[4].hydration_ml}`);

console.log(`\n${fail ? 'FAIL' : 'ALL PASS'}: ${pass} checks, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
