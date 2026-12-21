// Behavioural checks for the wellbeing helpers in src/utils/wellbeing.ts.
//
// The point of these checks is the direction of a number. Wellbeing is seven
// factors now -- mood joined the original six -- and four of them are better when
// low. A summary that averages the raw
// values reports a tense but alert day as "average", and every surface that
// trusts it -- the daily log chip, the journal score, a future chart -- is then
// subtly wrong in the same direction. So most of this file is about inversion,
// fallback and what happens to a missing answer.
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const check = (name, cond, detail = '') => {
    if (cond) { pass++; console.log(`  ok   ${name}`); }
    else { fail++; console.log(`  FAIL ${name}${detail ? ` -> ${detail}` : ''}`); }
};

// Same transform as verify-mood-math: TypeScript's own transpiler strips the
// annotations, so plain Node runs the code that ships rather than a hand-rolled
// copy of it.
const ts = (await import('typescript')).default;
const compile = path => ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

const load = (path, requireStub) => {
    const mod = { exports: {} };
    new Function('module', 'exports', 'require', compile(path))(mod, mod.exports, requireStub);
    return mod.exports;
};

// wellbeing.ts imports moodSeries for its colour ramp, so the stub returns the
// real mood module rather than a mock: the colour checks below are checking the
// shipped ramp, not one invented here.
const mood = load('src/utils/moodSeries.ts', () => ({}));
const mod = { exports: {} };
const stub = { exports: mood };
new Function('module', 'exports', 'require', compile('src/utils/wellbeing.ts'))(mod, mod.exports, () => stub.exports);
const m = mod.exports;

const close = (a, b) => typeof a === 'number' && Math.abs(a - b) < 1e-9;

console.log('== a high number is not always a good number ==');
const allEight = m.readingIndex({
    mood: 8, anxiety: 8, stress: 8, energy: 8, focus: 8, irritability: 8, loneliness: 8,
});
// Four negatives become 3, three positives stay 8: (12 + 24) / 7.
check('negative factors are inverted before averaging', close(allEight, 36 / 7), `got ${allEight}`);
check('a bad day does not read as an average day', allEight < 6);
check('mood is a positive factor now', m.readingIndex({ mood: 10 }) === 10);
check('high energy alone reads as good', m.readingIndex({ energy: 10 }) === 10);
check('high anxiety alone reads as bad', m.readingIndex({ anxiety: 10 }) === 1);
check('low anxiety alone reads as good', m.readingIndex({ anxiety: 1 }) === 10);

console.log('\n== an unrated slot is not a zero ==');
check('an empty reading has no index', m.readingIndex({}) === null);
check('no reading is null', m.readingIndex(undefined) === null);
check('an out-of-range value is not clamped', m.readingIndex({ energy: 11 }) === null);
check('a non-number is not a rating', m.readingIndex({ energy: 'high' }) === null);
check('missing factors are left out rather than called average', m.readingIndex({ energy: 10, anxiety: 2 }) === 9.5, `got ${m.readingIndex({ energy: 10, anxiety: 2 })}`);

console.log('\n== the day is the mean of the slots that were rated ==');
const day = {
    wellbeing_readings: {
        morning: { energy: 10 },
        evening: { energy: 2 },
    },
};
check('two rated slots average together', m.meanWellbeing(day) === 6);
check('an unrated afternoon is not half a day', m.slotIndex(day, 'afternoon') === null);
check('the mean of nothing rated is null', m.meanWellbeing({}) === null);

console.log('\n== old days keep exactly one reading ==');
const legacy = { anxiety: 6, energy: 4 };
const legacyReadings = m.readingsFromLog(legacy);
check('legacy values land in the evening', legacyReadings.evening?.anxiety === 6 && legacyReadings.evening?.energy === 4);
check('no morning is invented from them', legacyReadings.morning === undefined);
check('a row with no readings at all stays empty', Object.keys(m.readingsFromLog({})).length === 0);
const mixed = m.readingsFromLog({
    wellbeing_readings: { morning: { energy: 9 } },
    anxiety: 2,
});
check('a new-shape day does not mix in its old values', mixed.evening === undefined);
check('and its own reading survives', mixed.morning?.energy === 9);

console.log('\n== mood is folded into its own slot ==');
const legacyMood = m.readingsFromLog({
    morning_mood: 7, midday_mood: 5, evening_mood: 8,
});
check('the legacy morning column lands in the morning',
    legacyMood.morning?.mood === 7);
check('midday becomes the afternoon slot',
    legacyMood.afternoon?.mood === 5);
check('the legacy evening column lands in the evening',
    legacyMood.evening?.mood === 8);
const fusedMood = m.readingsFromLog({
    wellbeing_readings: { morning: { energy: 9, mood: 4 } },
    morning_mood: 7,
});
check('a fused mood wins over the legacy column',
    fusedMood.morning?.mood === 4);
check('and the other factors survive beside it',
    fusedMood.morning?.energy === 9);
const projected = m.moodColumnsFromReadings({
    morning: { mood: 6 },
    afternoon: { mood: 4 },
});
check('the mirror projects mood back to the legacy columns',
    projected.morning_mood === 6 && projected.midday_mood === 4 && projected.evening_mood === null);

console.log('\n== reading and writing one factor ==');
const start = { morning: { energy: 7, anxiety: 3 } };
const set = m.withWellbeingValue(start, 'morning', 'energy', 9);
check('setting one factor leaves the others alone', set.morning?.anxiety === 3);
check('it does not mutate the input', start.morning?.energy === 7);
const cleared = m.withWellbeingValue(set, 'morning', 'energy', null);
check('clearing removes the key', cleared.morning?.energy === undefined);
const emptied = m.withWellbeingValue(cleared, 'morning', 'anxiety', null);
check('clearing the last factor removes the slot', emptied.morning === undefined);
check('an emptied day has no wellbeing', m.hasWellbeing(emptied) === false);
check('a rated day has wellbeing', m.hasWellbeing(set) === true);
check('an empty object has no slot index', m.slotIndex({}, 'evening') === null);

console.log('\n== colour follows the factor, not the number ==');
check('a high anxiety score is not green', m.factorColor('anxiety', 10) === mood.moodColor(1));
check('a high mood score is green', m.factorColor('mood', 10) === mood.moodColor(10));
check('a high energy score is green', m.factorColor('energy', 10) === mood.moodColor(10));
check('an unrated factor falls back to the axis colour', m.factorColor('energy', null) === 'var(--chart-axis)');

console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILURES'}: ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
