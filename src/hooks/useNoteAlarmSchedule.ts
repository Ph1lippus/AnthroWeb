/**
 * The open page's alarm schedule, shared by its header controls and follow mode.
 *
 * The pill needs the countdown and the target; follow mode needs the target
 * block's ordinal. Deriving both from one parse, one clock and one selector is
 * what keeps them from disagreeing a tick apart. The provider above the routes
 * still owns ringing; this is only the live view for the page in front of you.
 */
import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { htmlToAlarmLines } from '../utils/noteAlarmHtml';
import { parseNoteAlarms } from '../utils/noteAlarmParser';
import type { ParsedNoteAlarm } from '../utils/noteAlarmParser';
import {
    setNoteAlarmsEnabled,
    useNoteAlarmsEnabled,
} from '../utils/noteAlarmSettings';
import {
    alarmTargetKey,
    selectAlarmTargets,
} from '../utils/noteAlarmTarget';
import type { AlarmTargets } from '../utils/noteAlarmTarget';
import { unlockAudio } from '../utils/timerChime';
import { requestNotificationPermission } from '../utils/timerNotification';

export interface NoteAlarmSchedule extends AlarmTargets {
    enabled: boolean;
    alarms: ParsedNoteAlarm[];
    now: number;
    /** Stable while the same block is the target; changes when it fires or moves on. */
    targetKey: string | null;
    /** Turn this page's alarms on or off, unlocking audio on the way on. */
    toggle: () => void;
}

export function useNoteAlarmSchedule(
    noteId: string,
    title: string,
    content: string,
): NoteAlarmSchedule {
    const enabled = useNoteAlarmsEnabled(noteId);
    // The editor updates on every keystroke; deferring the parse keeps the
    // header from doing a DOM walk while the user is still typing.
    const deferredContent = useDeferredValue(content);

    const alarms = useMemo(
        () => parseNoteAlarms(
            htmlToAlarmLines(deferredContent).map(line => line.text),
            title.trim() || 'Alarm',
        ),
        [deferredContent, title],
    );

    const [now, setNow] = useState(() => Date.now());

    useEffect(() => {
        if (!enabled) return;
        // A zero-delay kick rather than a synchronous `setNow`: the component
        // can sit switched off for hours, so the first interval tick is too
        // late to make the just-enabled label correct.
        const kick = window.setTimeout(() => setNow(Date.now()), 0);
        const id = window.setInterval(() => setNow(Date.now()), 1_000);
        return () => {
            window.clearTimeout(kick);
            window.clearInterval(id);
        };
    }, [enabled]);

    const { upcoming, recent, target } = useMemo(
        () => selectAlarmTargets(alarms, now),
        [alarms, now],
    );

    const targetKey = useMemo(
        () => alarmTargetKey(noteId, target),
        [noteId, target],
    );

    const toggle = useCallback(() => {
        if (enabled) {
            setNoteAlarmsEnabled(noteId, false);
            return;
        }

        // Both of these need the click that is happening right now.
        unlockAudio();
        void requestNotificationPermission();
        // The clock stopped ticking while the page was off, so bring it up to
        // date in the same render that enables the schedule. Otherwise the
        // first target would be chosen against an old `now` and follow mode
        // could scroll to a block that has already passed.
        setNow(Date.now());
        setNoteAlarmsEnabled(noteId, true);
    }, [enabled, noteId]);

    return { enabled, alarms, now, upcoming, recent, target, targetKey, toggle };
}
