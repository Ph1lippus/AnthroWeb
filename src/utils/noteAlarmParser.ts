/**
 * Parsing for the `@` time blocks a note can carry.
 *
 * The line is the unit, not the document. A block is written as
 *
 *     @1115–1125 — WATER SETUP
 *     @11:15 - 11:25 — WATER SETUP
 *     @1430 - Meeting with team
 *
 * and only the first form of each is what an alarm needs: a start time. The end
 * is kept because it is useful to show, but it never rings -- see
 * `NoteAlarmProvider`, which only schedules `startMinutes`.
 *
 * Leading whitespace is allowed, which is what lets a block sit inside a list
 * item. Nothing else about the line matters to the parser: the title is whatever
 * follows the time block, and detail lines are whatever follows the title until
 * a blank line or the next block.
 *
 * Everything here is pure so it can be tested without a DOM. The HTML-to-lines
 * half lives in `noteAlarmHtml.ts`; this file only ever sees text.
 */

/** A parsed time, as minutes since local midnight. */
export type MinuteOfDay = number;

/** The time-bearing part of a line, plus where it sat in that line. */
export interface AlarmLineMatch {
    startMinutes: MinuteOfDay;
    endMinutes: MinuteOfDay | null;
    /** Task title, trimmed. Empty when the line is just a time. */
    title: string;
    /** Index of the `@` in the source line. */
    matchStart: number;
    /** Index just past the start/end time block, for the editor decoration. */
    matchEnd: number;
    /** Index where the title text begins, after any separator. */
    titleStart: number;
    /** Index just past the title text, with trailing whitespace removed. */
    titleEnd: number;
}

/** One block, resolved and ready to schedule or render. */
export interface ParsedNoteAlarm {
    /**
     * Ordinal among the recognised blocks in this note, from zero.
     *
     * The editor walks its document and numbers the same blocks the same way,
     * which is what lets follow mode map "the next alarm" back to a line without
     * depending on exact text offsets between the saved HTML and the live
     * ProseMirror tree.
     */
    index: number;
    startMinutes: MinuteOfDay;
    endMinutes: MinuteOfDay | null;
    /** The task title, or the note title / "Alarm" when the line had none. */
    title: string;
    /** Indented lines, bullets and paragraphs under the block. */
    details: string[];
    /** Where the time block begins in its own line. */
    matchStart: number;
    /** Where the time block ends in its own line. */
    matchEnd: number;
}

const TIME_TOKEN = /^(\d{1,2}):?(\d{2})/;
const TIME_SEPARATOR = /[-–—]/;
const TITLE_SEPARATOR = /[-–—:]/;
/** A leading bullet marker, so details read as text rather than as markup. */
const DETAIL_MARKER = /^\s*(?:[-*•·–—]|\d+[.)])\s+/;

const pad2 = (value: number): string => String(value).padStart(2, '0');

/**
 * Read one `HHMM` or `HH:MM` token at `index`.
 *
 * Rejects hour > 23 and minute > 59 rather than clamping: `@2460` is a typo, and
 * a `00:00` alarm raised from it would be worse than no alarm at all. The
 * trailing-number check is what keeps `@12345` from parsing as 12:34 with a
 * stray `5` for a title.
 */
function readTimeAt(line: string, index: number): { minutes: MinuteOfDay; end: number } | null {
    const match = TIME_TOKEN.exec(line.slice(index));
    if (!match) return null;

    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
    if (hour > 23 || minute > 59) return null;

    const end = index + match[0].length;
    const next = line[end];
    // A digit immediately after the token means it was only half a number, and
    // `@12345` must not read as 12:34 with a title of "5". A colon is allowed
    // only as the separator people put after a time (`@1200: Standup`); a colon
    // followed by a digit is a seconds field this syntax does not support.
    if (next !== undefined) {
        if (/[0-9]/.test(next)) return null;
        if (next === ':' && /[0-9]/.test(line[end + 1] ?? '')) return null;
    }

    return { minutes: hour * 60 + minute, end };
}

/**
 * Parse a single line as an alarm block, or return null.
 *
 * A line only qualifies when its first non-whitespace character is `@`. That is
 * deliberately stricter than "contains an @": an email address, a mention or a
 * range written mid-sentence must not become an alarm.
 */
export function parseAlarmLine(line: string): AlarmLineMatch | null {
    const at = line.search(/\S/);
    if (at < 0 || line[at] !== '@') return null;

    let cursor = at + 1;
    while (cursor < line.length && /\s/.test(line[cursor])) cursor++;

    const start = readTimeAt(line, cursor);
    if (!start) return null;

    let timeEnd = start.end;
    let endMinutes: MinuteOfDay | null = null;
    let titleStart = start.end;

    // The first separator may introduce an end time, or may simply be the dash
    // between the clock and the task. Only a time following it means the former.
    let look = start.end;
    while (look < line.length && /\s/.test(line[look])) look++;
    const firstSeparator = line[look];

    if (firstSeparator && TIME_SEPARATOR.test(firstSeparator)) {
        let endCursor = look + 1;
        while (endCursor < line.length && /\s/.test(line[endCursor])) endCursor++;

        const end = readTimeAt(line, endCursor);
        if (end) {
            endMinutes = end.minutes;
            timeEnd = end.end;
            titleStart = end.end;
        } else {
            titleStart = look + 1;
        }
    }

    while (titleStart < line.length && /\s/.test(line[titleStart])) titleStart++;

    // The separator between the time block and the title is not part of the
    // title. One character only: a title is allowed to start with a dash.
    if (titleStart < line.length && TITLE_SEPARATOR.test(line[titleStart])) {
        const after = titleStart + 1;
        if (after < line.length) {
            titleStart = after;
            while (titleStart < line.length && /\s/.test(line[titleStart])) titleStart++;
        }
    }

    // Trailing whitespace belongs to the line, not to the title. The editor
    // decoration stops at the last real character so a highlight cannot trail
    // off into the whitespace before a soft wrap.
    let titleEnd = line.length;
    while (titleEnd > titleStart && /\s/.test(line[titleEnd - 1])) titleEnd--;

    return {
        startMinutes: start.minutes,
        endMinutes,
        title: line.slice(titleStart, titleEnd),
        matchStart: at,
        matchEnd: timeEnd,
        titleStart,
        titleEnd,
    };
}

/**
 * Turn a note's lines into blocks.
 *
 * A blank line closes the current block, as does the next `@` line. Everything
 * else under the block is a detail, with a leading list marker stripped so the
 * notification body reads as prose.
 */
export function parseNoteAlarms(
    lines: readonly string[],
    fallbackTitle = 'Alarm',
): ParsedNoteAlarm[] {
    const alarms: ParsedNoteAlarm[] = [];
    let current: ParsedNoteAlarm | null = null;

    for (const raw of lines) {
        const line = raw ?? '';
        const match = parseAlarmLine(line);

        if (match) {
            current = {
                index: alarms.length,
                startMinutes: match.startMinutes,
                endMinutes: match.endMinutes,
                title: match.title || fallbackTitle,
                details: [],
                matchStart: match.matchStart,
                matchEnd: match.matchEnd,
            };
            alarms.push(current);
            continue;
        }

        if (!current) continue;

        const text = line.trim();
        if (!text) {
            current = null;
            continue;
        }

        current.details.push(text.replace(DETAIL_MARKER, '').trim());
    }

    return alarms;
}

/** "07:30" in 24h, zero-padded. */
export function formatAlarmTimeLabel(minutes: MinuteOfDay): string {
    const normalized = ((minutes % 1440) + 1440) % 1440;
    return `${pad2(Math.floor(normalized / 60))}:${pad2(normalized % 60)}`;
}

/** Local `YYYY-MM-DD`, the day an occurrence belongs to. */
export function localDateKey(at: Date): string {
    return `${at.getFullYear()}-${pad2(at.getMonth() + 1)}-${pad2(at.getDate())}`;
}

/** Uppercase, dash-separated title fragment used in the persisted fired key. */
export function alarmSlug(title: string): string {
    const slug = title
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    return slug || 'ALARM';
}

/**
 * Stable key for one occurrence.
 *
 * The note id is prefixed because two pages can legitimately both say
 * `@0900 - Standup`; without the prefix the second one would be silenced by the
 * first one's fired marker. The visible part is still the readable
 * `YYYY-MM-DD_HHMM_TITLE` shape.
 */
export function alarmDedupeKey(
    noteId: string,
    dateKey: string,
    alarm: Pick<ParsedNoteAlarm, 'startMinutes' | 'title'>,
): string {
    const hhmm = `${pad2(Math.floor(alarm.startMinutes / 60))}${pad2(alarm.startMinutes % 60)}`;
    return `${noteId}|${dateKey}_${hhmm}_${alarmSlug(alarm.title)}`;
}

/** The instant this block's start comes round on the day of `day`. */
export function alarmOccurrenceAt(
    alarm: Pick<ParsedNoteAlarm, 'startMinutes'>,
    day: Date,
): number {
    return new Date(
        day.getFullYear(),
        day.getMonth(),
        day.getDate(),
        Math.floor(alarm.startMinutes / 60),
        alarm.startMinutes % 60,
        0,
        0,
    ).getTime();
}
