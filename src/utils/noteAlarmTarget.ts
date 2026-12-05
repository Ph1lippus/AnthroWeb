/**
 * Which alarm the open page should be showing right now.
 *
 * The header pill and follow mode have to agree about this, or the countdown
 * would promise one block while the view scrolled to another. Both therefore
 * read the same answer from here rather than each re-deriving it.
 *
 * The priority is deliberate: for a few seconds after an alarm comes due, that
 * alarm is the useful thing to look at, not the countdown to the next one. Once
 * that window closes the next future block takes over.
 */
import { alarmOccurrenceAt } from './noteAlarmParser';
import type { ParsedNoteAlarm } from './noteAlarmParser';

/** How long a block stays "the current alarm" after its start time. */
export const ALARM_RECENT_MS = 15_000;

export interface AlarmSlot {
    alarm: ParsedNoteAlarm;
    /** The instant this occurrence is, or was, due today. */
    at: number;
    /** True for the just-fired block, false for the next block. */
    fired: boolean;
}

export interface AlarmTargets {
    /** The next block whose start has not gone by. */
    upcoming: AlarmSlot | null;
    /** The block that came due within the last `ALARM_RECENT_MS`. */
    recent: AlarmSlot | null;
    /** What both the pill and follow mode should show: recent first, then next. */
    target: AlarmSlot | null;
}

/**
 * Pick today's next and just-fired alarms from a note's parsed blocks.
 *
 * Equal start times keep the first block in document order. That only matters
 * for two alarms written for the same minute, and picking the earlier ordinal
 * keeps the result stable between ticks.
 */
export function selectAlarmTargets(
    alarms: readonly ParsedNoteAlarm[],
    now: number,
): AlarmTargets {
    const day = new Date(now);
    let upcoming: AlarmSlot | null = null;
    let recent: AlarmSlot | null = null;

    for (const alarm of alarms) {
        const at = alarmOccurrenceAt(alarm, day);

        if (at >= now) {
            if (!upcoming || at < upcoming.at) {
                upcoming = { alarm, at, fired: false };
            }
        } else if (now - at < ALARM_RECENT_MS) {
            if (!recent || at > recent.at) {
                recent = { alarm, at, fired: true };
            }
        }
    }

    return { upcoming, recent, target: recent ?? upcoming };
}

/**
 * A string that changes exactly when follow mode should scroll.
 *
 * The ordinal identifies the block, the timestamp distinguishes today's
 * occurrence from tomorrow's, and `fired` makes the transition from countdown
 * to "Now" a change even though the block itself has not moved. Editing a title
 * leaves all three alone, so follow mode does not chase the caret while the
 * reader is typing.
 */
export function alarmTargetKey(noteId: string, slot: AlarmSlot | null): string | null {
    if (!slot) return null;
    return `${noteId}|${slot.alarm.index}|${slot.at}|${slot.fired ? 'fired' : 'next'}`;
}
