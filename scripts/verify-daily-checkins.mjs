import { readFileSync } from 'node:fs';

const ts = (await import('typescript')).default;
const source = ts.transpileModule(readFileSync('src/utils/dailyCheckins.ts', 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

const parseJournalDocument = (value, fields) => {
    if (fields.morning || fields.evening || fields.midday || fields.links.length) return fields;
    try {
        const parsed = JSON.parse(value || '{}');
        return {
            morning: typeof parsed.morning === 'string' ? parsed.morning : '',
            midday: typeof parsed.midday === 'string' ? parsed.midday : '',
            evening: typeof parsed.evening === 'string' ? parsed.evening : '',
            links: [],
        };
    } catch {
        return { ...fields, evening: value || '' };
    }
};
const wellbeing = {
    readingsFromLog: log => log?.wellbeing_readings ?? {},
    readingIndex: reading => reading && Object.values(reading).some(value => value != null) ? 5 : null,
};
const timeOfDaySource = ts.transpileModule(readFileSync('src/utils/timeOfDay.ts', 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const timeOfDayMod = { exports: {} };
new Function('module', 'exports', timeOfDaySource)(timeOfDayMod, timeOfDayMod.exports);

const mod = { exports: {} };
new Function('module', 'exports', 'require', source)(
    mod,
    mod.exports,
    path => path === './journalContent'
        ? { parseJournalDocument }
        : path === './timeOfDay'
            ? timeOfDayMod.exports
            : wellbeing,
);
const { dailyCheckinsFor } = mod.exports;

let pass = 0;
let fail = 0;
const check = (name, condition) => {
    if (condition) {
        pass += 1;
        console.log(`  ok   ${name}`);
    } else {
        fail += 1;
        console.log(`  FAIL ${name}`);
    }
};
const labels = (log, hour) => dailyCheckinsFor(log, hour).map(item => item.label);

console.log('\n== check-ins arrive at the right time ==');
check('nothing is due before the morning check-in window', labels(null, 5).length === 0);
const morning = labels(null, 8);
check('morning writing, wellbeing, wake time and sleep feel are surfaced',
    ['Morning journal', 'Morning wellbeing', 'Wake time', 'Sleep feel'].every(label => morning.includes(label)));

const afternoon = labels(null, 14);
check('morning misses remain visible and afternoon wellbeing becomes due',
    afternoon.includes('Morning journal') && afternoon.includes('Afternoon wellbeing'));

const evening = labels(null, 22);
check('late-day checklist includes journal, wellbeing, nutrition and bedtime',
    ['Evening journal', 'Evening wellbeing', 'Food & nutrition', 'Bedtime'].every(label => evening.includes(label)));

console.log('\n== completion and exceptions are respected ==');
const completed = {
    journal_morning: '<p>Morning entry</p>',
    journal_evening: '<p>Evening entry</p>',
    wake_time: '07:00',
    bedtime: '22:30',
    morning_feel: 7,
    calories: 1800,
    wellbeing_readings: {
        morning: { mood: 5 },
        afternoon: { mood: 5 },
        evening: { mood: 5 },
    },
};
check('completed entries disappear from the list', labels(completed, 22).length === 0);
check('a no-sleep day is not asked for wake, feel or bedtime',
    !labels({ no_sleep: true }, 22).some(label => ['Wake time', 'Sleep feel', 'Bedtime'].includes(label)));
check('an intentional cheat day is not asked for nutrition', !labels({ cheat_day: true }, 22).includes('Food & nutrition'));

console.log('\n== the top-bar checklist opens accessibly ==');
const ambientBar = readFileSync('src/Components/AmbientBar.tsx', 'utf8');
check('desktop pointer hover opens and closes the checklist',
    /onMouseEnter=\{\(\) => setCheckinsHovered\(true\)\}/.test(ambientBar)
    && /onMouseLeave=\{\(\) => setCheckinsHovered\(false\)\}/.test(ambientBar));
check('keyboard focus opens it and focus leaving the panel closes it',
    /onFocusCapture=\{\(\) => setCheckinsFocused\(true\)\}/.test(ambientBar)
    && /setCheckinsFocused\(false\)/.test(ambientBar));
check('click toggles only on touch or coarse-pointer devices',
    /matchMedia\('\(hover: none\), \(pointer: coarse\)'\)/.test(ambientBar)
    && /setCheckinsTouchOpen\(open => !open\)/.test(ambientBar));
check('the popover stays open while moving focus between its links',
    /event\.currentTarget\.contains\(next\)/.test(ambientBar));

console.log(fail === 0 ? `\nALL PASS: ${pass} checks` : `\n${fail} FAILED of ${pass + fail}`);
process.exit(fail === 0 ? 0 : 1);
