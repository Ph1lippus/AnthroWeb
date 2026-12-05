import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getUserNotes } from '../services/noteService';
import { queryKeys } from '../utils/queryKeys';
import { htmlToAlarmLines } from '../utils/noteAlarmHtml';
import {
    alarmDedupeKey,
    alarmOccurrenceAt,
    formatAlarmTimeLabel,
    localDateKey,
    parseNoteAlarms,
} from '../utils/noteAlarmParser';
import type { ParsedNoteAlarm } from '../utils/noteAlarmParser';
import { getLiveNote, useLiveNoteRevision } from '../utils/noteAlarmLive';
import {
    getEnabledNoteIds,
    subscribeNoteAlarmSettings,
} from '../utils/noteAlarmSettings';
import { playChime, unlockAudio } from '../utils/timerChime';
import { showNotification } from '../utils/timerNotification';
import { ALERT_VOLUME } from '../utils/timerMath';

/**
 * Note alarms that live above the routes.
 *
 * ## Why this is not inside the notes page
 *
 * The point of an alarm is that it reaches you from somewhere else in the app.
 * Mounting this in `NotesWorkspace` would mean an alarm only existed while the
 * page it was written on was open, which is the one place you do not need to be
 * reminded about the thing written there. It sits in `AuthenticatedApp` instead,
 * below the lock gate and above every route.
 *
 * ## Why it polls
 *
 * For the same reason `useAlarmScheduler` does: a `setTimeout` for seven hours
 * can be frozen by a backgrounded tab or lost across a device sleep, and then it
 * fires whenever the tab is restored rather than when the clock says. A fifteen
 * second poll derives the answer from `Date.now()` every time, and
 * `visibilitychange`/`focus` run it immediately on return, which is the moment
 * the slop would otherwise be noticed.
 *
 * ## Past times
 *
 * A block whose time has already passed when it is first seen is not armed. That
 * includes the first parse after a reload, which is what stops every overdue `@`
 * line from ringing the moment the app opens. An alarm that was armed *before*
 * its time still rings normally. `armedRef` is what tells the two cases apart;
 * the persisted fired map is what stops the same alarm ringing twice.
 */
const CHECK_MS = 15_000;
/** Typing gets a moment to settle before the scheduler re-reads the page. */
const LIVE_REPARSE_MS = 1_000;
const FIRED_STORAGE_KEY = 'anthroweb:note-alarms:fired:v1';

const EMPTY_IDS: ReadonlySet<string> = new Set();

interface ScheduledAlarm extends ParsedNoteAlarm {
    noteId: string;
    noteTitle: string;
}

function loadFired(): Map<string, string> {
    if (typeof localStorage === 'undefined') return new Map();
    try {
        const raw = localStorage.getItem(FIRED_STORAGE_KEY);
        if (!raw) return new Map();
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return new Map();
        const map = new Map<string, string>();
        for (const [key, value] of Object.entries(parsed)) {
            if (typeof value === 'string') map.set(key, value);
        }
        return map;
    } catch {
        return new Map();
    }
}

function saveFired(map: Map<string, string>): void {
    if (typeof localStorage === 'undefined') return;
    try {
        const obj: Record<string, string> = {};
        for (const [key, value] of map) obj[key] = value;
        localStorage.setItem(FIRED_STORAGE_KEY, JSON.stringify(obj));
    } catch {
        // Private mode or a full quota. The alarm still rings this session; it
        // may ring again on the next open, which is the safe failure.
    }
}

/** Play the chime and raise the system notification for one block. */
function fireAlarm(alarm: ScheduledAlarm): void {
    // Already unlocked by the toggle click that turned this note's alarms on.
    // Calling again is cheap and covers a context that went to sleep.
    unlockAudio();
    playChime(ALERT_VOLUME);

    const time = alarm.endMinutes === null
        ? formatAlarmTimeLabel(alarm.startMinutes)
        : `${formatAlarmTimeLabel(alarm.startMinutes)}–${formatAlarmTimeLabel(alarm.endMinutes)}`;

    const body = alarm.details.length > 0
        ? `${time}\n${alarm.details.join('\n')}`
        : time;

    void showNotification({
        title: alarm.title,
        body,
        // One slot per note, so a second alarm from the same page replaces the
        // first banner rather than stacking on top of it.
        tag: `anthroweb-note-alarm-${alarm.noteId}`,
    });
}

/**
 * Mounted once. Renders nothing; it only owns the schedule.
 *
 * The notes query is enabled only when at least one note has alarms on, so a
 * device that has never used the feature does not fetch every note in the
 * background just to discover there is nothing to do.
 */
export const NoteAlarmProvider: React.FC = () => {
    const enabledIds = useSyncExternalStore(
        subscribeNoteAlarmSettings,
        getEnabledNoteIds,
        () => EMPTY_IDS,
    );
    const liveRevision = useLiveNoteRevision();
    const [settledRevision, setSettledRevision] = useState(liveRevision);

    // Debounce the live overlay so a parse runs after the typist pauses, not on
    // every keystroke. The notes query's own changes are applied immediately;
    // they only arrive after an autosave anyway.
    useEffect(() => {
        const timer = window.setTimeout(() => setSettledRevision(liveRevision), LIVE_REPARSE_MS);
        return () => window.clearTimeout(timer);
    }, [liveRevision]);

    // A page whose alarms were switched on in an earlier visit has no click to
    // hang audio unlocking off. A suspended AudioContext makes the ring silent,
    // so the first gesture anywhere is spent resuming it -- once, and only while
    // there is actually an alarm to protect.
    useEffect(() => {
        if (enabledIds.size === 0) return;

        const unlock = () => {
            unlockAudio();
            window.removeEventListener('pointerdown', unlock, true);
            window.removeEventListener('keydown', unlock, true);
        };

        window.addEventListener('pointerdown', unlock, true);
        window.addEventListener('keydown', unlock, true);
        return () => {
            window.removeEventListener('pointerdown', unlock, true);
            window.removeEventListener('keydown', unlock, true);
        };
    }, [enabledIds.size]);

    const notesQuery = useQuery({
        queryKey: queryKeys.notes,
        queryFn: getUserNotes,
        enabled: enabledIds.size > 0,
    });

    const alarms = useMemo<ScheduledAlarm[]>(() => {
        // The overlay is mutable state, so the revision is what tells this memo
        // that `getLiveNote` now has something new to say.
        void settledRevision;
        if (enabledIds.size === 0) return [];

        const out: ScheduledAlarm[] = [];
        for (const note of notesQuery.data ?? []) {
            const noteId = note.id;
            if (!noteId || !enabledIds.has(noteId)) continue;

            // The open page's unsaved text wins over the last autosaved copy.
            const live = getLiveNote(noteId);
            const content = live?.content ?? note.content ?? '';
            if (!content) continue;

            const noteTitle = (live?.title ?? note.title ?? '').trim() || 'Alarm';
            const parsed = parseNoteAlarms(
                htmlToAlarmLines(content).map(line => line.text),
                noteTitle,
            );

            for (const alarm of parsed) {
                out.push({ ...alarm, noteId, noteTitle });
            }
        }
        return out;
    }, [enabledIds, notesQuery.data, settledRevision]);

    const firedRef = useRef<Map<string, string>>(loadFired());
    /**
     * Occurrences that were seen before their time.
     *
     * A key is added here when a future alarm is parsed. If the same key is
     * later found in the past, it has earned its ring. Without the set, the
     * first check after loading would be unable to distinguish "this came due
     * while the app was open" from "this was already overdue when the page
     * loaded", and the latter must stay silent.
     */
    const armedRef = useRef<Set<string>>(new Set());

    useEffect(() => {
        if (alarms.length === 0) {
            // Turning a note off, or throwing it away, must not leave a key
            // armed to ring if the same note is turned back on afterwards.
            armedRef.current.clear();
            return;
        }

        const check = () => {
            const now = new Date();
            const today = localDateKey(now);
            const nowMs = now.getTime();
            const fired = firedRef.current;
            let dirty = false;

            // Yesterday's markers must not silence today's occurrence.
            for (const [key, day] of Array.from(fired)) {
                if (day !== today) {
                    fired.delete(key);
                    dirty = true;
                }
            }
            for (const key of Array.from(armedRef.current)) {
                if (!key.includes(`|${today}_`)) armedRef.current.delete(key);
            }

            // Keys that are armed but no longer in the document must be forgotten.
            // Otherwise switching a page's alarms off before its time and back on
            // afterwards would find the old key still armed and ring a time that
            // had already passed in the meantime -- which is exactly the late ring
            // the past-time rule exists to prevent.
            const currentKeys = new Set<string>();

            for (const alarm of alarms) {
                const key = alarmDedupeKey(alarm.noteId, today, alarm);
                currentKeys.add(key);
                if (fired.get(key) === today) continue;

                const occurrence = alarmOccurrenceAt(alarm, now);

                if (occurrence > nowMs) {
                    armedRef.current.add(key);
                    continue;
                }

                if (!armedRef.current.has(key)) {
                    // Already in the past when first seen. Remember it so an
                    // edit cannot turn it into a brand new due alarm.
                    fired.set(key, today);
                    dirty = true;
                    continue;
                }

                fired.set(key, today);
                armedRef.current.delete(key);
                dirty = true;
                fireAlarm(alarm);
            }

            for (const key of Array.from(armedRef.current)) {
                if (!currentKeys.has(key)) armedRef.current.delete(key);
            }

            if (dirty) saveFired(fired);
        };

        check();
        const id = window.setInterval(check, CHECK_MS);

        const onVisible = () => {
            if (document.visibilityState === 'visible') check();
        };
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('focus', check);

        return () => {
            window.clearInterval(id);
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('focus', check);
        };
    }, [alarms]);

    return null;
};
