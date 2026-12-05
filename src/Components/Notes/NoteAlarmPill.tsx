import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import { htmlToAlarmLines } from '../../utils/noteAlarmHtml';
import {
    alarmOccurrenceAt,
    formatAlarmTimeLabel,
    parseNoteAlarms,
} from '../../utils/noteAlarmParser';
import type { ParsedNoteAlarm } from '../../utils/noteAlarmParser';
import {
    setNoteAlarmsEnabled,
    useNoteAlarmsEnabled,
} from '../../utils/noteAlarmSettings';
import { unlockAudio } from '../../utils/timerChime';
import { requestNotificationPermission } from '../../utils/timerNotification';

interface NoteAlarmPillProps {
    noteId: string;
    title: string;
    content: string;
}

interface AlarmSlot {
    alarm: ParsedNoteAlarm;
    at: number;
}

function formatCountdown(ms: number): string {
    if (ms <= 0) return 'Now';
    if (ms < 60_000) return `in ${Math.max(1, Math.ceil(ms / 1_000))}s`;
    if (ms < 3_600_000) return `in ${Math.ceil(ms / 60_000)}m`;

    const hours = Math.floor(ms / 3_600_000);
    const minutes = Math.ceil((ms % 3_600_000) / 60_000);
    return minutes > 0 ? `in ${hours}h ${minutes}m` : `in ${hours}h`;
}

function describeAlarm(alarm: ParsedNoteAlarm): string {
    const end = alarm.endMinutes === null
        ? ''
        : `–${formatAlarmTimeLabel(alarm.endMinutes)}`;
    return `${alarm.title} · ${formatAlarmTimeLabel(alarm.startMinutes)}${end}`;
}

/**
 * The countdown / on-off pill at the left of the note header.
 *
 * Off is a quiet bell. On is the same bell with the time left until the next
 * `@` block, and clicking it again turns the page's alarms off. Turning it on
 * is also the gesture that unlocks audio and asks for notification permission:
 * both are only granted by a click, and asking here means the alarm that rings
 * an hour later is not silent because the permission prompt appeared at the
 * wrong moment.
 */
const NoteAlarmPill: React.FC<NoteAlarmPillProps> = ({ noteId, title, content }) => {
    const enabled = useNoteAlarmsEnabled(noteId);
    // The editor updates on every keystroke; deferring the parse keeps the
    // header pill from doing a DOM walk while the user is still typing.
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

    const { upcoming, recent } = useMemo<{
        upcoming: AlarmSlot | null;
        recent: AlarmSlot | null;
    }>(() => {
        const day = new Date(now);
        let next: AlarmSlot | null = null;
        let justFired: AlarmSlot | null = null;

        for (const alarm of alarms) {
            const at = alarmOccurrenceAt(alarm, day);
            if (at >= now) {
                if (!next || at < next.at) next = { alarm, at };
            } else if (now - at < 15_000) {
                if (!justFired || at > justFired.at) justFired = { alarm, at };
            }
        }

        return { upcoming: next, recent: justFired };
    }, [alarms, now]);

    let label = 'Alarms off';
    let tip = 'Turn on alarms for this page';
    let stateClass = '';
    let icon = <BellOff size={13} />;

    if (enabled) {
        // Recently fired wins over the next one: for the few seconds after an
        // alarm, the useful thing to show is that it just happened, not a
        // countdown that has already moved on.
        if (recent) {
            label = 'Now';
            tip = `Alarm: ${describeAlarm(recent.alarm)}`;
            stateClass = ' note-alarm-pill--on note-alarm-pill--now';
            icon = <Bell size={13} />;
        } else if (upcoming) {
            label = formatCountdown(upcoming.at - now);
            tip = `Next: ${describeAlarm(upcoming.alarm)}`;
            stateClass = ' note-alarm-pill--on';
            icon = <Bell size={13} />;
        } else {
            label = 'No alarms';
            tip = 'Alarms are on, but no @ time is left today on this page';
            stateClass = ' note-alarm-pill--on note-alarm-pill--idle';
            icon = <Bell size={13} />;
        }
    }

    const handleClick = () => {
        if (enabled) {
            setNoteAlarmsEnabled(noteId, false);
            return;
        }

        // Both of these need the click that is happening right now.
        unlockAudio();
        void requestNotificationPermission();
        setNoteAlarmsEnabled(noteId, true);
    };

    return (
        <button
            type="button"
            className={`note-alarm-pill${stateClass}`}
            onClick={handleClick}
            data-tip={tip}
            aria-label={enabled
                ? `Turn off alarms for this page (${label})`
                : 'Turn on alarms for this page'}
            aria-pressed={enabled}
        >
            {icon}
            <span className="note-alarm-pill-label">{label}</span>
        </button>
    );
};

export default NoteAlarmPill;
