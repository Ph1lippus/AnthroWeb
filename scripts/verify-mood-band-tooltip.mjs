/**
 * The morning/evening chart's tooltip.
 *
 * The bug this locks down was not a wrong number -- every number in the payload
 * was real -- but four rows where there should have been two, all labelled
 * "Evening rating". The band helpers that shade the gap between the ratings were
 * being counted as measurements, and the label test compared `name` (a display
 * string) instead of `dataKey` (the series field).
 *
 * So this checks the function the chart uses, not a re-implementation of it, and
 * then checks that the component actually routes its tooltip through it.
 */
import { readFileSync } from 'node:fs';

const ts = (await import('typescript')).default;
const source = ts.transpileModule(
    readFileSync('src/Components/MindCharts/moodBand.ts', 'utf8'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } },
).outputText;

const mod = { exports: {} };
new Function('module', 'exports', source)(mod, mod.exports);
const { moodBandTooltip, moodBandRating, moodBandDelta } = mod.exports;

let pass = 0, fail = 0;
const check = (name, condition, detail = '') => {
    if (condition) { pass++; console.log(`  ok   ${name}`); }
    else { fail++; console.log(` FAIL  ${name}${detail ? ` -> ${detail}` : ''}`); }
};

// The exact shape Recharts produced on a day rated 6 in the morning and 5 in the
// evening. The two band helpers are the rows before the actual lines.
const reported = [
    { dataKey: 'bandHigh', value: 6, name: 'bandHigh' },
    { dataKey: 'bandLow', value: 5, name: 'bandLow' },
    { dataKey: 'morningMood', value: 6, name: 'Morning rating' },
    { dataKey: 'eveningMood', value: 5, name: 'Evening rating' },
];

console.log('\n== the reported tooltip ==');
const fixed = moodBandTooltip(reported);
check('only two rows remain', fixed.rows.length === 2, `${fixed.rows.length} rows`);
check('the band helpers are gone', fixed.rows.every(row => row.key === 'morning' || row.key === 'evening'));
check('morning comes first, with its value', fixed.rows[0]?.key === 'morning' && fixed.rows[0]?.value === 6,
    JSON.stringify(fixed.rows[0]));
check('evening comes second, with its value', fixed.rows[1]?.key === 'evening' && fixed.rows[1]?.value === 5,
    JSON.stringify(fixed.rows[1]));
check('the labels are not both "Evening rating"',
    fixed.rows[0]?.label === 'Morning' && fixed.rows[1]?.label === 'Evening',
    fixed.rows.map(row => row.label).join(' / '));
check('the swing is evening minus morning', fixed.delta === -1, `got ${fixed.delta}`);

console.log('\n== rating spelling ==');
check('a whole rating is "6/10"', moodBandRating(6) === '6/10');
check('a fractional rating is rounded once', moodBandRating(6.46) === '6.5/10', moodBandRating(6.46));
check('a missing rating says so', moodBandRating(null) === 'not rated');
check('an even day says so', moodBandDelta(0) === 'even all day');
check('a better evening is signed', moodBandDelta(2) === '+2 evening vs morning', moodBandDelta(2));
check('a worse evening is signed', moodBandDelta(-2) === '−2 evening vs morning', moodBandDelta(-2));
check('one rating cannot make a swing', moodBandDelta(null) === 'needs both ratings');

console.log('\n== one-sided and empty days ==');
const eveningOnly = moodBandTooltip([{ dataKey: 'eveningMood', value: 7 }]);
check('an evening-only day still shows two rows', eveningOnly.rows.length === 2);
check('the morning is not rated, not zero', eveningOnly.rows[0]?.value === null);
check('the evening keeps its value', eveningOnly.rows[1]?.value === 7);
check('and there is no swing', eveningOnly.delta === null);
const bandOnly = moodBandTooltip([{ dataKey: 'bandHigh', value: 9 }, { dataKey: 'bandLow', value: 2 }]);
check('a band-only payload invents no rating',
    bandOnly.rows.every(row => row.value === null), JSON.stringify(bandOnly.rows));
check('an empty payload is survivable', moodBandTooltip(undefined).rows.length === 2);

console.log('\n== the chart uses this ==');
const chart = readFileSync('src/Components/MindCharts/MoodBandChart.tsx', 'utf8');
check('the default tooltip formatter is gone', !chart.includes("name === 'morningMood'"));
check('the chart renders the custom tooltip', chart.includes('content={<MoodTooltip />}'));
check('both band helpers are excluded from the payload twice over',
    (chart.match(/tooltipType="none"/g) ?? []).length === 2,
    `${(chart.match(/tooltipType="none"/g) ?? []).length} found`);

console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILURES'}: ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
