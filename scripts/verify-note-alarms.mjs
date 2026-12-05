/**
 * Behavioural checks for note alarms.
 *
 * The parser is the part that decides whether an `@` line becomes a ring, so it
 * is tested against the real module rather than a copy. The forms that matter
 * are the ones people actually type: a colon or no colon, an en dash or a
 * hyphen, a start-only block, and detail lines in a list underneath.
 *
 * The HTML half is tested in jsdom because the parser is deliberately fed one
 * line at a time. That split is what makes the same logic work for the stored
 * document, the editor's live copy and these assertions; if the walk between
 * them lost a line or glued two blocks together, none of the line-level tests
 * above would notice.
 */
import { register } from 'node:module';
import { JSDOM } from 'jsdom';

register(new URL('./lib/ts-extension-resolver.mjs', import.meta.url));

const {
    parseAlarmLine,
    parseNoteAlarms,
    formatAlarmTimeLabel,
    localDateKey,
    alarmSlug,
    alarmDedupeKey,
    alarmOccurrenceAt,
} = await import('../src/utils/noteAlarmParser.ts');
const { htmlToAlarmLines } = await import('../src/utils/noteAlarmHtml.ts');
const {
    selectAlarmTargets,
    alarmTargetKey,
    ALARM_RECENT_MS,
} = await import('../src/utils/noteAlarmTarget.ts');

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
globalThis.DOMParser = dom.window.DOMParser;

let pass = 0;
let fail = 0;
const check = (name, cond, detail = '') => {
    if (cond) { pass++; console.log(`  ok   ${name}`); }
    else { fail++; console.log(`  FAIL ${name}${detail ? ` -> ${detail}` : ''}`); }
};

const same = (name, actual, expected) => {
    check(name, JSON.stringify(actual) === JSON.stringify(expected), `got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
};

// ============================================================================
// THE LINE
// ============================================================================

console.log('\n== a time block is read as a start, an optional end and a title ==');

const enDash = parseAlarmLine('@1115\u20131125 \u2014 WATER SETUP');
check('no-colon en-dash range parses', enDash !== null);
same('start is 11:15', enDash?.startMinutes, 11 * 60 + 15);
same('end is 11:25', enDash?.endMinutes, 11 * 60 + 25);
same('title is the text after the block', enDash?.title, 'WATER SETUP');

const colon = parseAlarmLine('@11:15 - 11:25 \u2014 WATER SETUP');
same('colon range start', colon?.startMinutes, 675);
same('colon range end', colon?.endMinutes, 685);
same('colon range title', colon?.title, 'WATER SETUP');

const hyphen = parseAlarmLine('@11:15-11:25 WATER SETUP');
same('hyphen with no spaces still finds the end', hyphen?.endMinutes, 685);
same('hyphen with no spaces still finds the title', hyphen?.title, 'WATER SETUP');

const startOnly = parseAlarmLine('@1430 - Meeting with team');
same('start-only parses', startOnly?.startMinutes, 870);
same('start-only has no end', startOnly?.endMinutes, null);
same('start-only title', startOnly?.title, 'Meeting with team');

const startNoColon = parseAlarmLine('@1430 Meeting with team');
same('start-only with no separator parses', startNoColon?.startMinutes, 870);
same('start-only with no separator title', startNoColon?.title, 'Meeting with team');

const indented = parseAlarmLine('    @0900 \u2014 Standup');
check('leading whitespace is allowed', indented !== null);
same('the @ is still found at its own offset', indented?.matchStart, 4);
same('indented title', indented?.title, 'Standup');

const midnight = parseAlarmLine('@0000 \u2014 Midnight');
same('00:00 is a real time, not a missing one', midnight?.startMinutes, 0);
same('23:59 is a real time', parseAlarmLine('@2359 - Last call')?.startMinutes, 23 * 60 + 59);

console.log('\n== not every line with a time is an alarm ==');

check('a line without @ is ignored', parseAlarmLine('10:00 - Lunch') === null);
check('an @ mid-sentence is ignored', parseAlarmLine('Meet at the @11:15 spot') === null);
check('an out-of-range hour is rejected', parseAlarmLine('@2460 - Nothing') === null);
check('an out-of-range minute is rejected', parseAlarmLine('@1160 - Nothing') === null);
check('a single-digit minute is rejected rather than guessed', parseAlarmLine('@11:5 - Nothing') === null);
check('a bare @ is not an alarm', parseAlarmLine('@ hello') === null);

console.log('\n== the title keeps its own punctuation ==');

same(
    'only the first dash after the time is eaten',
    parseAlarmLine('@1200 - A - B')?.title,
    'A - B',
);
same(
    'a colon after the time is a separator too',
    parseAlarmLine('@1200: Standup')?.title,
    'Standup',
);
same(
    'a time block with no title is empty, not the separator',
    parseAlarmLine('@1200 -')?.title,
    '',
);

console.log('\n== the editor knows where the time stops and the title begins ==');

same('title starts after the range separator', enDash?.titleStart, 13);
same('title ends at the last real character', enDash?.titleEnd, 24);
same(
    'trailing whitespace is outside the title',
    parseAlarmLine('@0900 \u2014 Standup   ')?.titleEnd,
    15,
);
same(
    'a start-only block begins its title after the space',
    parseAlarmLine('@1430 Meeting')?.titleStart,
    6,
);
same(
    'a title-less block has an empty range',
    (() => {
        const empty = parseAlarmLine('@1200 -');
        return empty ? empty.titleEnd - empty.titleStart : null;
    })(),
    0,
);

// ============================================================================
// THE BLOCK
// ============================================================================

console.log('\n== detail lines belong to the block above them ==');

const blocks = parseNoteAlarms([
    '@1115\u20131125 \u2014 WATER SETUP',
    '  - Fill the tank',
    '  - Check the valve',
    '',
    '@1200 - Lunch',
    'with team',
    '@1300 - Standup',
    'notes for standup',
]);

same('three blocks are found', blocks.length, 3);
same('the first block has two details', blocks[0].details, ['Fill the tank', 'Check the valve']);
same('a blank line closes the block', blocks[1].details, ['with team']);
same('the next @ closes the block too', blocks[2].details, ['notes for standup']);
same('a block without a title gets the fallback', parseNoteAlarms(['@1200'], 'My page')[0].title, 'My page');

same(
    'bullets and numbers are stripped from details',
    parseNoteAlarms(['@1200 - Lunch', '  - one', '  1. two', '  \u2022 three'])[0].details,
    ['one', 'two', 'three'],
);

same(
    'blocks are numbered in document order, skipping non-alarm lines',
    parseNoteAlarms([
        'Intro',
        '',
        '@0900 - First',
        'detail',
        '@1200 - Second',
        '',
        '@1500 - Third',
    ]).map(alarm => alarm.index),
    [0, 1, 2],
);

// ============================================================================
// THE DOCUMENT
// ============================================================================

console.log('\n== stored HTML keeps its block structure ==');

const lines = htmlToAlarmLines(
    '<p>Intro</p>'
    + '<p>@1115\u20131125 \u2014 WATER SETUP</p>'
    + '<ul><li><p>Fill tank</p></li><li><p>Open valve</p></li></ul>'
    + '<p></p>'
    + '<p>@14:30 - Meeting with team</p>'
    + '<p>Bring notes</p>',
);

same('paragraphs and list items each become a line', lines.map(line => line.text), [
    'Intro',
    '@1115\u20131125 \u2014 WATER SETUP',
    'Fill tank',
    'Open valve',
    '',
    '@14:30 - Meeting with team',
    'Bring notes',
]);
same('the list under the first block is its details', parseNoteAlarms(lines.map(l => l.text))[0].details, ['Fill tank', 'Open valve']);
same('the paragraph under the second block is its detail', parseNoteAlarms(lines.map(l => l.text))[1].details, ['Bring notes']);

const taskLines = htmlToAlarmLines(
    '<ul data-type="taskList">'
    + '<li data-checked="false"><label><input type="checkbox"><span></span></label><div><p>@0900 - Water plants</p><p>Shed tap</p></div></li>'
    + '<li data-checked="true"><label><input type="checkbox" checked><span></span></label><div><p>Done item</p></div></li>'
    + '</ul>',
);
same('task items are walked without the label markup', taskLines.map(line => line.text), [
    '@0900 - Water plants',
    'Shed tap',
    'Done item',
]);
same('a task item can hold the alarm', parseNoteAlarms(taskLines.map(l => l.text))[0].startMinutes, 540);

const inline = htmlToAlarmLines('<p>@0900 - A<br>B</p><p>@1000 - C</p>');
same('a hard break splits one paragraph into lines', inline.map(line => line.text), ['@0900 - A', 'B', '@1000 - C']);
same('the line after a hard break is a detail', parseNoteAlarms(inline.map(l => l.text))[0].details, ['B']);

// ============================================================================
// KEYS AND OCCURRENCES
// ============================================================================

console.log('\n== the fired key identifies one occurrence, not one line ==');

same('time labels are zero-padded 24h', formatAlarmTimeLabel(675), '11:15');
same('midnight label', formatAlarmTimeLabel(0), '00:00');
same('the label wraps rather than showing 24:00', formatAlarmTimeLabel(1440), '00:00');
same('slug keeps words and drops punctuation', alarmSlug('R\u00e9union \u2014 \u00e9quipe!'), 'REUNION-EQUIPE');
same('an empty title still gets a slug', alarmSlug('!!!'), 'ALARM');
same(
    'the key is readable and note-scoped',
    alarmDedupeKey('note-1', '2026-12-05', { startMinutes: 675, title: 'Water Setup' }),
    'note-1|2026-12-05_1115_WATER-SETUP',
);
check(
    'two notes with the same line do not collide',
    alarmDedupeKey('note-1', '2026-12-05', { startMinutes: 675, title: 'Water Setup' })
        !== alarmDedupeKey('note-2', '2026-12-05', { startMinutes: 675, title: 'Water Setup' }),
);
check(
    'changing the title changes the key, so an edit is not the old firing',
    alarmDedupeKey('note-1', '2026-12-05', { startMinutes: 675, title: 'Water Setup' })
        !== alarmDedupeKey('note-1', '2026-12-05', { startMinutes: 675, title: 'Water Setup 2' }),
);

const day = new Date(2026, 11, 5, 8, 0, 0);
same('the occurrence lands on the given day at the parsed time', alarmOccurrenceAt({ startMinutes: 675 }, day), new Date(2026, 11, 5, 11, 15, 0).getTime());
same('the local date key is the calendar day, not UTC', localDateKey(day), '2026-12-05');

// ============================================================================
// THE TARGET
// ============================================================================

console.log('\n== the current target is the fired block, then the next one ==');

const targetAlarms = parseNoteAlarms([
    '@1115 - Water setup',
    '@1200 - Lunch',
    '@1300 - Standup',
]);

const beforeFirst = new Date(2026, 11, 5, 11, 0, 0).getTime();
const first = selectAlarmTargets(targetAlarms, beforeFirst);
same('before the first alarm the next block is the target', first.target?.alarm.index, 0);
check('nothing has fired before the first alarm', first.recent === null);
same('the countdown points at the first start', first.upcoming?.alarm.startMinutes, 675);

const justFired = new Date(2026, 11, 5, 11, 15, 5).getTime();
const fired = selectAlarmTargets(targetAlarms, justFired);
same('a just-fired block becomes the target', fired.target?.alarm.index, 0);
check('the target is marked as fired', fired.target?.fired === true);
same('the next block is still known as upcoming', fired.upcoming?.alarm.index, 1);

const windowClosed = new Date(2026, 11, 5, 11, 15, 15).getTime();
const movedOn = selectAlarmTargets(targetAlarms, windowClosed);
same('after the recent window the target moves to the next block', movedOn.target?.alarm.index, 1);
check('the recent block is no longer current', movedOn.recent === null);
same(
    'the recent window boundary is exclusive on the far side',
    selectAlarmTargets(
        targetAlarms,
        new Date(2026, 11, 5, 11, 15, 0).getTime() + ALARM_RECENT_MS - 1,
    ).target?.alarm.index,
    0,
);

const afterAll = new Date(2026, 11, 5, 14, 0, 0).getTime();
const noneLeft = selectAlarmTargets(targetAlarms, afterAll);
check('with nothing upcoming there is no target', noneLeft.target === null);

const firstKey = alarmTargetKey('note-1', first.target);
const firedKey = alarmTargetKey('note-1', fired.target);
const nextKey = alarmTargetKey('note-1', movedOn.target);
check('firing changes the follow key even though the block is the same', firstKey !== firedKey);
check('moving to the next block changes the follow key', firedKey !== nextKey);
check('no target has no key', alarmTargetKey('note-1', null) === null);
same(
    'the key names the note, the block ordinal and the occurrence',
    firedKey,
    `note-1|0|${new Date(2026, 11, 5, 11, 15, 0).getTime()}|fired`,
);

console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILURES'}: ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
