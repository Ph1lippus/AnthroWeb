import React, { useEffect } from 'react';
import type { RefObject } from 'react';
import NoteAlarmPill from './NoteAlarmPill';
import NoteAlarmFollowButton from './NoteAlarmFollowButton';
import type { NoteEditorHandle } from './NoteEditor';
import { useNoteAlarmSchedule } from '../../hooks/useNoteAlarmSchedule';
import { useNoteAlarmFollow } from '../../utils/noteAlarmSettings';

interface NoteAlarmClusterProps {
    noteId: string;
    title: string;
    content: string;
    /** The editor whose pane follow mode scrolls. Read live on each attempt. */
    editorRef: RefObject<NoteEditorHandle | null>;
}

/**
 * The header's alarm controls, plus the follow-mode effect.
 *
 * This is separate from `NoteEditorPane` so the once-a-second countdown ticks
 * this small cluster rather than re-rendering the title, tags and ProseMirror
 * editor with it. The schedule is still one instance, shared by the pill and
 * follow mode, so they cannot disagree about the target.
 */
const NoteAlarmCluster: React.FC<NoteAlarmClusterProps> = ({
    noteId,
    title,
    content,
    editorRef,
}) => {
    const schedule = useNoteAlarmSchedule(noteId, title, content);
    const following = useNoteAlarmFollow();
    const { enabled, targetKey } = schedule;
    const followAlarmIndex = schedule.target?.alarm.index ?? null;

    // Follow mode moves the view only when the target changes: on activation,
    // when a different block becomes next, and when the current one fires.
    // There is deliberately no scroll listener, so a reader who scrolls away is
    // left where they put themselves until the next alarm takes over.
    useEffect(() => {
        if (!following || !enabled || followAlarmIndex === null) return;

        const alarmIndex = followAlarmIndex;
        let cancelled = false;
        let frame = 0;
        let attempts = 0;

        const attempt = () => {
            if (cancelled) return;
            if (editorRef.current?.scrollToAlarm(alarmIndex)) return;

            // The editor chunk is lazy, and its imperative handle exists before
            // the ProseMirror view does. Retry briefly rather than never moving
            // because the first pass arrived a frame early.
            attempts += 1;
            if (attempts < 120) frame = window.requestAnimationFrame(attempt);
        };

        attempt();

        return () => {
            cancelled = true;
            window.cancelAnimationFrame(frame);
        };
    }, [following, enabled, targetKey, followAlarmIndex, editorRef]);

    return (
        <div className="note-alarm-cluster">
            <NoteAlarmPill schedule={schedule} />
            {enabled && <NoteAlarmFollowButton />}
        </div>
    );
};

export default NoteAlarmCluster;
