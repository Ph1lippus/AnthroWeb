/**
 * Hydration and quality-macro behaviour in the nutrition log.
 *
 * Milk (and any other drink logged with a volume) must contribute to the same
 * fluid total as water, and that total is what gets written to daily_logs.water.
 * An explicit `hydration_ml` overrides the derivation (0 excludes), while a
 * missing fibre/sugar/sodium column stays unknown rather than scoring as zero.
 */
import { register } from 'node:module';

register('./resolve-ts-extensions.mjs', import.meta.url);

const { hydrationForEntry, hydrationTotal, volumeToMl } = await import(
    '../src/utils/nutritionHydration.ts'
);
const { parseFoodPaste, toFoodEntry } = await import('../src/utils/nutritionParse.ts');
const { nutritionMetricsFor, nutritionScoreFor } = await import('../src/utils/nutritionScore.ts');

let pass = 0, fail = 0;
const check = (name, cond, detail = '') => {
    if (cond) { pass++; console.log(`  ok   ${name}`); }
    else { fail++; console.log(` FAIL  ${name}${detail ? ` -> ${detail}` : ''}`); }
};

const entry = (over = {}) => ({
    meal: 'breakfast', name: 'Milk', quantity: 1, unit: 'ml',
    hydration_ml: null, calories: null, protein: null, carbs: null,
    fat: null, fiber: null, sugar: null, sodium: null,
    ...over,
});

console.log('\n== hydration math ==');
check('250 ml milk hydrates 250 ml', hydrationForEntry(entry({ quantity: 250, unit: 'ml' })) === 250);
check('0.5 l milk hydrates 500 ml', hydrationForEntry(entry({ quantity: 0.5, unit: 'l' })) === 500);
check('1 cup milk hydrates 240 ml', hydrationForEntry(entry({ quantity: 1, unit: 'cup' })) === 240);
check('8 fl oz milk hydrates ~236.6 ml',
    Math.abs(hydrationForEntry(entry({ quantity: 8, unit: 'fl oz' })) - 236.6) < 0.2,
    String(hydrationForEntry(entry({ quantity: 8, unit: 'fl oz' }))));
check('water without a unit still falls back to ml',
    hydrationForEntry(entry({ meal: 'water', quantity: 300, unit: null })) === 300);
check('food logged in grams does not guess hydration',
    hydrationForEntry(entry({ quantity: 200, unit: 'g' })) === 0);
check('explicit hydration_ml covers gram-logged milk',
    hydrationForEntry(entry({ quantity: 200, unit: 'g', hydration_ml: 200 })) === 200);
check('explicit 0 excludes an entry',
    hydrationForEntry(entry({ quantity: 250, unit: 'ml', hydration_ml: 0 })) === 0);
check('non-volume units are not treated as ml', volumeToMl(3, 'pieces') === null);
check('a day sums water, milk and explicit hydration',
    hydrationTotal([
        entry({ meal: 'water', quantity: 500, unit: 'ml' }),
        entry({ meal: 'breakfast', quantity: 250, unit: 'ml' }),
        entry({ meal: 'lunch', quantity: 200, unit: 'g', hydration_ml: 195 }),
        entry({ meal: 'snack', quantity: 50, unit: 'g' }),
    ]) === 945);

console.log('\n== paste parsing ==');
const milkLine = parseFoodPaste('Milk 250 ml');
check('"Milk 250 ml" parses quantity, unit and no macros',
    milkLine.length === 1 && milkLine[0].name === 'Milk' && milkLine[0].quantity === 250
    && milkLine[0].unit === 'ml' && milkLine[0].calories === null
    && milkLine[0].fiber === null && milkLine[0].hydration_ml === null,
    JSON.stringify(milkLine[0]));

const pipeWater = parseFoodPaste('Water | 250 | ml');
check('"Water | 250 | ml" is a hydration entry',
    pipeWater.length === 1 && pipeWater[0].meal === 'water' && pipeWater[0].quantity === 250,
    JSON.stringify(pipeWater[0]));

const table = parseFoodPaste([
    'Name | quantity | unit | kcal | protein | carbs | fat | fiber | sugar | sodium | hydration (ml)',
    'Milk | 250 | ml | 150 | 8 | 12 | 8 | 0 | 12 | 100 | 250',
    'Oats | 50 | g | 190 | 7 | 33 | 3 | 5 | 1 | 2 | 0',
].join('\n'));
check('header table keeps quality macros and hydration',
    table.length === 2 && table[0].hydration_ml === 250 && table[0].fiber === 0
    && table[1].fiber === 5 && table[1].hydration_ml === 0,
    JSON.stringify(table));

const labelled = parseFoodPaste('Milk | 250 | ml | 150 | 8 | 12 | 8');
check('positional row with separate unit cell parses macros and volume',
    labelled.length === 1 && labelled[0].quantity === 250 && labelled[0].unit === 'ml'
    && labelled[0].calories === 150 && labelled[0].protein === 8 && labelled[0].carbs === 12
    && labelled[0].fat === 8 && labelled[0].hydration_ml === null,
    JSON.stringify(labelled[0]));

const pasted = toFoodEntry(table[1], '2026-12-23', 0);
check('toFoodEntry preserves null quality macros and explicit hydration',
    pasted.hydration_ml === 0 && pasted.fiber === 5 && pasted.sodium === 2,
    JSON.stringify(pasted));

console.log('\n== strict quality labels and sparse inserts ==');
const fiveNumbers = parseFoodPaste('Milk | 250 | ml | 150 | 8 | 12 | 8');
check('5 positional numbers do not invent quality macros',
    fiveNumbers[0].fiber === null && fiveNumbers[0].sugar === null && fiveNumbers[0].sodium === null,
    JSON.stringify(fiveNumbers[0]));

const sevenNumbers = parseFoodPaste('Chicken | 200 | g | 330 | 60 | 0 | 8 | 0 | 0 | 90');
check('7 positional numbers stop at 4 macros (no positional guessing)',
    sevenNumbers[0].calories === 330 && sevenNumbers[0].protein === 60
    && sevenNumbers[0].carbs === 0 && sevenNumbers[0].fat === 8
    && sevenNumbers[0].fiber === null && sevenNumbers[0].sugar === null
    && sevenNumbers[0].sodium === null,
    JSON.stringify(sevenNumbers[0]));

const labelledQuality = parseFoodPaste('Oats 50 g 190 7 33 3 fiber 5g sugar: 1g sodium 2mg');
check('explicitly labelled quality tokens are read and removed from the name',
    labelledQuality.length === 1 && labelledQuality[0].name === 'Oats'
    && labelledQuality[0].quantity === 50 && labelledQuality[0].unit === 'g'
    && labelledQuality[0].calories === 190 && labelledQuality[0].fiber === 5
    && labelledQuality[0].sugar === 1 && labelledQuality[0].sodium === 2,
    JSON.stringify(labelledQuality[0]));

const { parseDayTotals } = await import('../src/utils/nutritionParse.ts');
const dayTotals = parseDayTotals('2000 kcal 150p 200c 70f 30g fiber 2000mg sodium');
check('day totals take 4 positional macros and labelled quality only',
    dayTotals.calories === 2000 && dayTotals.protein === 150 && dayTotals.carbs === 200
    && dayTotals.fat === 70 && dayTotals.fiber === 30 && dayTotals.sugar === null
    && dayTotals.sodium === 2000,
    JSON.stringify(dayTotals));

const sparse = toFoodEntry(fiveNumbers[0], '2026-12-24', 0);
check('sparse insert omits unknown optional keys entirely',
    !('fiber' in sparse) && !('sugar' in sparse) && !('sodium' in sparse)
    && !('hydration_ml' in sparse) && !('raw_text' in sparse) && !('unit_id' in sparse),
    JSON.stringify(sparse));

console.log('\n== quality macro scoring ==');
const noQuality = [entry({ name: 'Milk', quantity: 250, unit: 'ml', calories: 150, protein: 8, carbs: 12, fat: 8 })];
const metricsMissing = nutritionMetricsFor({ calories: 150, protein: 8, carbs: 12, fat: 8, fiber: 0, sugar: 0, sodium: 0, hydration: 250 }, noQuality, null);
check('absent fibre, sugar and sodium are marked unlogged',
    ['fiber', 'sugar', 'sodium'].every(key => metricsMissing.find(m => m.key === key)?.score.logged === false));
check('missing quality macros do not distort the score',
    nutritionScoreFor(metricsMissing) === Math.round(
        metricsMissing.filter(m => m.score.logged).reduce((s, m) => s + m.score.score, 0)
        / metricsMissing.filter(m => m.score.logged).length));

const withQuality = [entry({ fiber: 30, sugar: 20, sodium: 1000 })];
const metricsLogged = nutritionMetricsFor({ calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 30, sugar: 20, sodium: 1000, hydration: 0 }, withQuality, null);
check('logged fibre at target scores 100',
    metricsLogged.find(m => m.key === 'fiber')?.score.score === 100);
check('logged sugar under limit scores 100',
    metricsLogged.find(m => m.key === 'sugar')?.score.score === 100);
check('logged sodium at half limit scores above 50',
    (metricsLogged.find(m => m.key === 'sodium')?.score.score ?? 0) > 50);

console.log('\n== hydration in the breakdown ==');
const withDrink = nutritionMetricsFor(
    { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0, hydration: 250 },
    [entry({ name: 'Water', quantity: 250, unit: 'ml' })],
    null,
);
const hydrationMetric = withDrink.find(m => m.key === 'hydration');
check('a logged drink scores hydration', hydrationMetric?.score.logged === true && hydrationMetric?.value === 250);
check('250 ml against the 2500 ml default goal scores 0', hydrationMetric?.score.score === 0);
const fullGoal = nutritionMetricsFor(
    { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0, hydration: 2500 },
    [entry({ name: 'Water', quantity: 2500, unit: 'ml' })],
    null,
);
check('hitting the hydration goal scores 100', fullGoal.find(m => m.key === 'hydration')?.score.score === 100);
const dryDay = nutritionMetricsFor(
    { calories: 300, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0, hydration: 0 },
    [entry({ name: 'Oats', quantity: 80, unit: 'g', calories: 300 })],
    null,
);
check('a day with no fluid leaves hydration unlogged',
    dryDay.find(m => m.key === 'hydration')?.score.logged === false);

console.log(fail === 0 ? `\nALL PASS: ${pass} passed, 0 failed` : `\nFAILURES: ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
