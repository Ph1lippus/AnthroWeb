import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Copy, Flag, Trash2 } from 'lucide-react';
import SetTable, { SetCounter } from './SetTable';
import ExerciseNameInput from './ExerciseNameInput';
import {
    useActiveTemplate,
    useSessionsByDate,
    useSessionExercises,
    useSaveSession,
    useWorkoutPlan,
    useStartSessionFromPlan,
    useCompleteSessionFromPlan,
    usePlanSession,
    useTodaysPlanSessions,
    useDeleteLoggedSession,
} from '../../hooks/useWorkouts';
import { setDailyLogGym } from '../../services/workoutService';
import { useNotice } from '../Feedback/useNotice';
import { useConfirmModal } from '../../hooks/useConfirmModal';
import type { CardioSegment, CardioSegmentType, WorkoutExerciseLog } from '../../services/workoutService';
import { useUserSettings } from '../../hooks/useUserSettings';
import { addDays, isDateString } from '../../utils/dates';

import { DAY_NAMES } from '../../utils/workoutStats';
import {
    detailToRows,
    rowsToDetail,
    parseInputNumber,
    type ActivityType,
    type WorkoutSet,
} from '../../utils/workoutSets';
import { getPlanForDay } from '../../services/workoutService';

interface DraftRow {
    /**
     * Identity for this row while it is being edited, before it has a database
     * id. Without it two exercises added in one sitting share a React key and a
     * written-back id can only be matched by name.
     */
    key: string;
    id?: string;
    exercise_name: string;
    /** The library row this came from, so the log joins back to `exercises`. */
    exercise_id?: string | null;
    activity_type: ActivityType;
    planned: boolean;
    completed: boolean;
    sets_detail: WorkoutSet[];
    duration_minutes?: number | null;
    distance_km?: number | null;
    machine_level?: number | null;
    machine_incline?: number | null;
    machine_speed?: number | null;
    avg_hr?: number | null;
    hr_max?: number | null;
    hr_1_min?: number | null;
    hr_2_min?: number | null;
    calories?: number | null;
    avg_watts?: number | null;
    max_watts?: number | null;
    cardio_segments: CardioSegment[];
}

/** A row identity that does not need the network or a secure context. */
const draftKey = (): string =>
    typeof crypto?.randomUUID === 'function'
        ? crypto.randomUUID()
        : `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

const recoveryClass = (drop: number): string =>
    drop >= 30 ? 'workout-hrr--excellent' : drop >= 20 ? 'workout-hrr--good' : drop >= 12 ? 'workout-hrr--fair' : 'workout-hrr--low';

/**
 * What the active template offers for a day that has no session yet.
 *
 * This is the answer to "I went to the gym and today is Friday and the template
 * has something for Friday" -- the plan is shown, and starting the session
 * copies it in. Two things it deliberately does not do:
 *
 * It does not create the session on arrival. Opening a day you are only looking
 * at should not leave an empty session behind for every date you browse.
 *
 * It does not mark the day trained. That is the difference between opening a
 * session and finishing one, and conflating them would put a half-filled session
 * into the streak, the heatmap and the daily log's score.
 *
 * The copy used to say "the active template has no exercises for this day",
 * which was simply false in the common case: the template did have them, the day
 * had just never been marked, so nothing had copied them across yet.
 */
const PlanPreview: React.FC<{
    date: string;
    weekday: number;
    onStarted: () => void;
}> = ({ date, weekday, onStarted }) => {
    const { activeTemplate } = useActiveTemplate();
    const { data: plan = [], isLoading } = useWorkoutPlan(weekday);
    /* Today's planned sessions, so the day can be started from one of them and
       remember which. That back-reference is what makes the target intensity
       comparable with what the day actually was. */
    const { data: todaysSessions = [] } = useTodaysPlanSessions(weekday);
    const start = useStartSessionFromPlan();
    const complete = useCompleteSessionFromPlan();

    const hasPlan = plan.length > 0;
    const exercisesBySession = useMemo(() => {
        const map = new Map<string, typeof plan>();
        for (const session of todaysSessions) {
            map.set(session.id!, plan.filter(row => row.session_id === session.id));
        }
        return map;
    }, [todaysSessions, plan]);

    return (
        <div className="plan-preview">
            <div className="plan-preview__head">
                <p className="workout-empty__title" style={{ margin: 0 }}>
                    {hasPlan
                        ? `${DAY_NAMES[weekday]} — ${activeTemplate?.name ?? 'the active template'} has ${plan.length} exercise${plan.length === 1 ? '' : 's'}`
                        : `Nothing planned for ${DAY_NAMES[weekday]}`}
                </p>
                <p className="workout-empty__text" style={{ marginTop: '0.3rem' }}>
                    {hasPlan
                        ? 'Starting copies the plan in so you fill in what you actually did. It edits this day only — the template stays as it is.'
                        : activeTemplate
                            ? 'The active template has no exercises for this day. You can still log a session and add what you did below.'
                            : 'No active template. Add what you did below, or make a template for the week.'}
                </p>
            </div>


            <div className="plan-preview__actions">
                {todaysSessions.map(session => {
                    const rows = exercisesBySession.get(session.id!) ?? [];
                    return (
                        <React.Fragment key={session.id}>
                            <button
                                className="btn-action btn-action--primary"
                                disabled={start.isPending || complete.isPending || isLoading}
                                onClick={async () => {
                                    await start.mutateAsync({ date, planSessionId: session.id });
                                    onStarted();
                                }}
                            >
                                <Flag size={11} className="mr-1" />
                                {start.isPending ? 'Starting…' : `Start ${session.name}`}
                                {rows.length > 0 && ` · ${rows.length}`}
                            </button>
                            <button
                                className="btn-action"
                                disabled={start.isPending || complete.isPending || isLoading}
                                onClick={async () => {
                                    await complete.mutateAsync({ date, planSessionId: session.id! });
                                    onStarted();
                                }}
                            >
                                {complete.isPending ? 'Completing…' : 'Done'}
                            </button>
                        </React.Fragment>
                    );
                })}
                {todaysSessions.length === 0 && hasPlan && (
                    <button
                        className="btn-action btn-action--primary"
                        disabled={start.isPending || isLoading}
                        onClick={async () => {
                            await start.mutateAsync({ date });
                            onStarted();
                        }}
                    >
                        <Flag size={11} className="mr-1" />
                        {start.isPending ? 'Starting…' : 'Start session'}
                    </button>
                )}
                <button
                    className="btn-action"
                    disabled={start.isPending}
                    onClick={async () => {
                        await start.mutateAsync({ date, seedPlan: false });
                        onStarted();
                    }}
                >
                    Start empty
                </button>
            </div>
        </div>
    );
};

interface SessionEditorProps {
    date: string;
    /** Edit this specific session when several exist for the day. */
    sessionId?: string | null;
    /** Close the editor, or step to another day when given one. */
    onNavigate: (date?: string) => void;
}

/**
 * One session, one day -- the editor that replaces the mosaic while it is open.
 *
 * The date arrives as a prop so the page stays URL-driven:
 * /Workouts?day=2026-10-12 is linkable, the browser's Back closes the editor,
 * and the mark-a-day panel, the recent strip and the daily log's Gym link all
 * open the same day through the same route.
 *
 * The day's exercises come from the session's own rows, materialised from the
 * template when it was marked. That is what makes this a record of what happened
 * rather than a live view of a plan that may since have been rewritten -- and it
 * is why saving here never touches the template.
 */
const SessionEditor: React.FC<SessionEditorProps> = ({ date, sessionId, onNavigate }) => {
    const weightUnit = useUserSettings().settings?.weight_unit ?? 'kg';
    const weekday = new Date(`${date}T00:00:00`).getDay();
    const { notify } = useNotice();
    const { showConfirm } = useConfirmModal();

    const { activeTemplate } = useActiveTemplate();
    const { data: sessionsForDate = [], isLoading: sessionsLoading } = useSessionsByDate(date);
    const session = sessionId
        ? sessionsForDate.find(item => item.id === sessionId) ?? null
        : sessionsForDate[0] ?? null;
    const { data: stored, isLoading: exercisesLoading } = useSessionExercises(session?.id);
    const sessionLoading = sessionsLoading;
    /* The planned session this day was started from, for the target/actual
       comparison below. Read from the log row's own back-reference, so it stays
       correct after the plan is edited. */
    const { data: planSession = null } = usePlanSession(session?.plan_session_id);

    const [rows, setRows] = useState<DraftRow[]>([]);
    const [intensity, setIntensity] = useState(5);
    const [duration, setDuration] = useState('');
    const [notes, setNotes] = useState('');
    const [sessionName, setSessionName] = useState('');
    const [copied, setCopied] = useState(false);
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState(false);
    const [newName, setNewName] = useState('');
    const [newType, setNewType] = useState<ActivityType>('strength');
    // Held alongside the name rather than read back off the input, because the
    // picker clears the id on every keystroke and only onPick sets it again.
    const [newExerciseId, setNewExerciseId] = useState<string | null>(null);

    const saveSession = useSaveSession();
    const deleteSession = useDeleteLoggedSession();
    // A wrapper rather than a ref forwarded into ExerciseNameInput: that component
    // owns its input ref internally, and reaching the input by query keeps the
    // two components from having to agree on one.
    const addInputRef = useRef<HTMLDivElement | null>(null);

    // Reset when the day changes, or the next day's data would render under the
    // previous day's heading. Declared before the hydration effect on purpose: both
    // run on every day change, and in this order the guard is cleared first, so
    // the hydration below is allowed to fire for the day that just arrived.
    const loadedFor = useRef<string | null>(null);

    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const inFlightRef = useRef<Promise<void> | null>(null);
    const savingRef = useRef(0);
    /** The save a timer is holding, so leaving the day can run it rather than lose it. */
    const flushRef = useRef<(() => void) | null>(null);

    /* A pending save has to survive a day change and an unmount.
     *
     * Both used to `clearTimeout`, which threw the edit away: stepping to another
     * day inside the debounce window lost it silently, and so did the browser's Back
     * button. So the timer is cancelled and the save is run instead. `handleSave`
     * holds the day it was scheduled for, so it lands on the day it was made for
     * rather than the one on screen by the time it fires. */
    const flushPendingSave = useCallback(() => {
        if (saveTimerRef.current) {
            clearTimeout(saveTimerRef.current);
            saveTimerRef.current = null;
        }
        flushRef.current?.();
        flushRef.current = null;
    }, []);

    useEffect(() => {
        flushPendingSave();
        loadedFor.current = null;
    }, [date, flushPendingSave]);

    // Hydrate once per session. Re-running on every server response would throw
    // away whatever the user had typed but not yet saved. The ref guard also
    // keeps this out of the set-state-in-effect pattern the linter looks for.
    useEffect(() => {
        if (!session?.id || exercisesLoading || loadedFor.current === session.id) return;
        loadedFor.current = session.id;

        // Populating the editor from server data is an external-system sync.
        // The ref guard keeps it out of the set-state-in-effect pattern the
        // linter looks for, because it cannot fire on a render where nothing
        // the user cares about changed.
        setIntensity(session.intensity ?? 5);
        setDuration(session.duration_minutes?.toString() ?? '');
        setNotes(session.notes ?? '');
        setSessionName(session.name ?? planSession?.name ?? '');
        setRows((stored ?? []).map(row => ({
            key: draftKey(),
            id: row.id,
            exercise_name: row.exercise_name,
            exercise_id: row.exercise_id,
            activity_type: row.activity_type,
            planned: row.planned,
            completed: row.completed,
            sets_detail: row.activity_type === 'strength'
                ? detailToRows(
                    row.sets_detail ?? [],
                    Math.max(1, row.sets_detail?.length ?? 0),
                    row.reps ?? undefined,
                    row.weight ?? undefined,
                )
                : [],
            duration_minutes: row.duration_minutes ?? null,
            distance_km: row.distance_km ?? null,
            machine_level: row.machine_level ?? null,
            machine_incline: row.machine_incline ?? null,
            machine_speed: row.machine_speed ?? null,
            avg_hr: row.avg_hr ?? null,
            hr_max: row.hr_max ?? null,
            hr_1_min: row.hr_1_min ?? null,
            hr_2_min: row.hr_2_min ?? null,
            calories: row.calories ?? null,
            avg_watts: row.avg_watts ?? null,
            max_watts: row.max_watts ?? null,
            cardio_segments: row.cardio_segments ?? [],
        })));
    }, [session, stored, exercisesLoading]);

    // After hydrating from server data, if the session has no exercises,
    // try to materialize the plan for this day so the user can edit it.
    // This handles the case where a session was marked trained but exercises
    // were never materialized, or the session was created without a plan.
    useEffect(() => {
        if (rows.length === 0 && stored?.length === 0 && session?.id && session.plan_session_id && !exercisesLoading) {
            const weekday = new Date(`${date}T00:00:00`).getDay();
            getPlanForDay(weekday).then(plan => {
                const sessionPlan = plan.filter(row => row.session_id === session.plan_session_id);
                if (sessionPlan.length > 0) {
                    setRows(sessionPlan.map(row => ({
                        key: draftKey(),
                        id: undefined,
                        exercise_name: row.exercise_name,
                        exercise_id: row.exercise_id ?? null,
                        activity_type: row.activity_type,
                        planned: true,
                        completed: true,
                        sets_detail: row.activity_type === 'strength' ? detailToRows([], 1) : [],
                        cardio_segments: [],
                        duration_minutes: row.target_duration_minutes ?? null,
                        distance_km: row.target_distance_km ?? null,
                        })));
                }
            });
        }
    }, [date, session?.id, session?.plan_session_id, stored, rows.length, exercisesLoading]);

    // A row emptied by its delete button is hidden at once; the save turns it
    // into a real DELETE. A blank row left on screen looks like it failed.
    const visible = rows.filter(row => row.exercise_name.trim());
    const doneCount = visible.filter(row => row.completed).length;
    const totalSets = visible.filter(row => row.completed && row.activity_type === 'strength')
        .reduce((n, row) => n + row.sets_detail.length, 0);
    const progress = visible.length > 0 ? doneCount / visible.length * 100 : 0;

    /* The ids the insert actually produced.
     *
     * `saveSessionExercises` numbers every kept row with `position: index`, and
     * `getSessionExercises` reads them back in `position` order, so the nth row
     * sent is the nth row returned. Without writing those ids back the draft
     * keeps `id: undefined` for anything added since the day loaded, the next save
     * reads that as "insert", and every later blur appended another copy of the
     * same exercise.
     *
     * Sessions written by the earlier build already hold duplicates, which shifts
     * that alignment, so a row whose name does not line up falls back to the first
     * unclaimed server row of the same name. An id only ever goes to a row that has
     * none, and a row that already has one claims its id first. */
    const adoptServerIds = useCallback((saved: WorkoutExerciseLog[], draft: DraftRow[]) => {
        const claimedIds = new Set<string>();
        const claimedNames = new Set<string>();
        for (const row of draft) if (row.id) claimedIds.add(row.id);

        const ids = new Map<string, string>();
        draft.filter(row => row.exercise_name.trim()).forEach((row, index) => {
            const name = row.exercise_name.trim();
            // Skip if this name was already claimed (prevents duplicates of same-named exercises)
            if (claimedNames.has(name.toLowerCase())) return;
            claimedNames.add(name.toLowerCase());

            const byPosition = saved[index];
            const match = byPosition?.exercise_name.trim() === name
                ? byPosition
                : saved.find(candidate =>
                    candidate.exercise_name.trim() === name && !claimedIds.has(candidate.id ?? ''));
            if (!match?.id) return;
            claimedIds.add(match.id);
            ids.set(row.key, match.id);
        });

        if (ids.size === 0) return;
        setRows(current => current.map(row => {
            const id = ids.get(row.key);
            return id && !row.id ? { ...row, id } : row;
        }));
    }, []);

    /* Track which exercise names (lowercased) have been claimed to prevent
     * duplicate server ids for exercises with the same name, which would cause
     * the same exercise to appear multiple times in the session.
     */
    /* One write at a time. Two saves in flight overlap in the one way that
     * duplicates exercises: each asks for this date's session, each finds the same
     * one or creates one, and each inserts every row it was handed that had no id.
     * Chaining behind the previous write settles that -- the same callback on both
     * sides of the `then` so a failed write does not wedge the queue. */
    const enqueue = useCallback((write: () => Promise<void>) => {
        const previous = inFlightRef.current ?? Promise.resolve();
        const next = previous.then(write, write);
        inFlightRef.current = next.then(() => undefined, () => undefined);
        return next;
    }, []);

    // Wrapped rather than a plain function so `scheduleSave` below keeps a stable
    // identity -- a new one every render would restart the debounce timer on every
    // keystroke and the save would never fire.
    const handleSave = useCallback(async (draftRows = rows) => {
        if (saveTimerRef.current) {
            clearTimeout(saveTimerRef.current);
            saveTimerRef.current = null;
        }
        flushRef.current = null;

        savingRef.current += 1;
        setSaving(true);
        try {
            await enqueue(async () => {
                const result = await saveSession.mutateAsync({
                    date,
                    sessionId: session?.id ?? null,
                    createIfMissing: true,
                    // Any edit auto-logs the session (no separate "Log session" step).
                    // Completing is idempotent and keeps phone/PC in sync via the gym
                    // habit the daily log and charts read.
                    header: {
                        name: sessionName.trim() || null,
                        completed: true,
                        intensity,
                        duration_minutes: duration.trim() ? parseInt(duration, 10) : null,
                        // Null is intentional: an empty note must clear the
                        // previously saved value rather than leave it behind.
                        notes: notes.trim() || null,
                        workout_template_id: activeTemplate?.id ?? null,
                    },
                    exercises: draftRows.map(row => ({
                        id: row.id,
                        exercise_name: row.exercise_name,
                        exercise_id: row.exercise_id ?? null,
                        activity_type: row.activity_type,
                        completed: row.completed,
                        sets_detail: rowsToDetail(row.sets_detail),
                        duration_minutes: row.duration_minutes ?? null,
                        distance_km: row.distance_km ?? null,
                        machine_level: row.machine_level ?? null,
                        machine_incline: row.machine_incline ?? null,
                        machine_speed: row.machine_speed ?? null,
                        avg_hr: row.avg_hr ?? null,
                        hr_max: row.hr_max ?? null,
                        hr_1_min: row.hr_1_min ?? null,
                        hr_2_min: row.hr_2_min ?? null,
                        calories: row.calories ?? null,
                        avg_watts: row.avg_watts ?? null,
                        max_watts: row.max_watts ?? null,
                        cardio_segments: row.cardio_segments,
                    })),
                });
                await setDailyLogGym(date, true);
                adoptServerIds(result.saved, draftRows);
                setSaved(true);
            });
        } catch (error) {
            console.error('Could not save the session:', error);
            notify('error', error instanceof Error ? error.message : 'Could not save the session.');
        } finally {
            savingRef.current -= 1;
            setSaving(savingRef.current > 0);
        }
    }, [enqueue, adoptServerIds, saveSession, date, session?.id, sessionName, intensity, duration, notes, activeTemplate, rows, notify]);

    const handleDelete = useCallback(() => {
        if (!session?.id) return;
        showConfirm({
            title: 'Delete this session?',
            description: `This removes the ${date} session and its logged exercises. This cannot be undone.`,
            confirmLabel: 'Delete session',
            danger: true,
            onConfirm: async () => {
                try {
                    await deleteSession.mutateAsync({ sessionId: session.id!, date });
                    notify('info', 'Session deleted.');
                    onNavigate();
                } catch (error) {
                    console.error('Could not delete the session:', error);
                    notify('error', error instanceof Error ? error.message : 'Could not delete the session.');
                }
            },
            onCancel: () => undefined,
        });
    }, [session, date, deleteSession, showConfirm, notify, onNavigate]);

    const copyWorkout = useCallback(async () => {
        const lines = [
            `Workout: ${date}`,
            `Duration: ${duration || '—'} min`,
            `Notes: ${notes || '—'}`,
            '',
            ...visible.map((row, index) => [
                `${index + 1}. ${row.exercise_name} (${row.activity_type})`,
                ...(row.activity_type === 'strength'
                    ? [
                        `Sets: ${row.sets_detail.length}`,
                        ...row.sets_detail.map((set, setIndex) => `  Set ${setIndex + 1}: ${set.reps ?? '—'} reps × ${set.weight ?? '—'} kg`),
                    ]
                    : []),
                row.duration_minutes != null ? `Duration: ${row.duration_minutes} min` : '',
                row.distance_km != null ? `Distance: ${row.distance_km} km` : '',
                row.machine_level != null ? `Level: ${row.machine_level}` : '',
                row.machine_incline != null ? `Incline: ${row.machine_incline}` : '',
                row.machine_speed != null ? `Speed: ${row.machine_speed}` : '',
                row.calories != null ? `Calories: ${row.calories}` : '',
                row.avg_watts != null ? `Average watts: ${row.avg_watts}` : '',
                row.max_watts != null ? `Maximum watts: ${row.max_watts}` : '',
                row.avg_hr != null ? `Average HR: ${row.avg_hr}` : '',
                row.hr_max != null ? `HR max: ${row.hr_max}` : '',
                row.hr_1_min != null ? `HR +1 min: ${row.hr_1_min}` : '',
                row.hr_2_min != null ? `HR +2 min: ${row.hr_2_min}` : '',
                row.cardio_segments.length ? `Segments: ${row.cardio_segments.map(segment => `${segment.type}, ${segment.duration_minutes ?? '—'} min, level ${segment.level ?? '—'}, speed ${segment.speed ?? '—'}, HR ${segment.avg_hr ?? '—'}/${segment.max_hr ?? '—'}`).join(' | ')}` : '',
            ].filter(Boolean).join('\n')),
        ].join('\n');
        try {
            await navigator.clipboard.writeText(lines);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1800);
        } catch (error) {
            console.error('Could not copy workout:', error);
        }
    }, [date, duration, notes, visible]);

    /* Autosave on leaving a field, the way the daily log autosaves.
     *
     * This replaced a "Save progress" and a "Complete" button. Both were wrong in
     * the same way: the first wrote `completed: false`, so saving your work on a
     * day the daily log had already ticked as trained silently un-completed it and
     * the year chart went blank for that square. The second completed a day as a
     * side effect of logging it, from a page that has no business deciding whether
     * a day counts.
     *
     * On blur rather than on every keystroke, because rows here change
     * structurally -- adding, removing or ticking a row is not a keystroke, and
     * those changes need saving just as much. A short debounce still applies so
     * tabbing through four fields in a row is one write rather than four. */
    const scheduleSaveRows = useCallback((draftRows: DraftRow[]) => {
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        flushRef.current = () => { void handleSave(draftRows); };
        saveTimerRef.current = setTimeout(() => {
            saveTimerRef.current = null;
            flushRef.current = null;
            void handleSave(draftRows);
        }, 600);
    }, [handleSave]);
    const scheduleSave = useCallback(() => {
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        flushRef.current = () => { void handleSave(); };
        saveTimerRef.current = setTimeout(() => {
            saveTimerRef.current = null;
            flushRef.current = null;
            void handleSave();
        }, 600);
    }, [handleSave]);

    useEffect(() => () => { flushPendingSave(); }, [flushPendingSave]);

    const loading = sessionLoading || (session?.id ? exercisesLoading : false);
    if (loading) return <p className="form-label">Loading&hellip;</p>;

    /* What the planned session asked for, against what this day turned out to
       be. Only available once the log row records which plan session it
       followed, which happens when the day is started from one. */
    const targetIntensity = planSession?.target_intensity ?? null;
    const actualIntensity = session?.intensity ?? null;
    const delta = targetIntensity != null && actualIntensity != null
        ? actualIntensity - targetIntensity
        : null;

    return (
        <div className="workout-mosaic workout-mosaic--split">
            {/* ---- Date, effort, notes ---- */}
            <div className="workout-mosaic__col workout-mosaic__days">
                <div className="card">
                    <div className="card-header">
                        <h3 className="card-title" style={{ width: '100%' }}>
                            <div className="daily-log-daynav" style={{ flex: 1 }}>
                                <button
                                    type="button"
                                    className="daily-log-daynav-btn"
                                    onClick={() => onNavigate(addDays(date, -1))}
                                    aria-label="Previous day"
                                >
                                    <ChevronLeft size={15} />
                                </button>
                                <span className="daily-log-daynav-label" style={{ minWidth: '9rem' }}>{date}</span>
                                <label className="daily-log-daynav-btn" data-tip="Pick a day">
                                    <Calendar size={14} aria-hidden="true" />
                                    <span className="sr-only">Pick a day</span>
                                    <input
                                        type="date"
                                        className="daily-log-daynav-input"
                                        value={date}
                                        onChange={e => {
                                            if (isDateString(e.target.value)) onNavigate(e.target.value);
                                        }}
                                    />
                                </label>
                                <button
                                    type="button"
                                    className="daily-log-daynav-btn"
                                    onClick={() => onNavigate(addDays(date, 1))}
                                    aria-label="Next day"
                                >
                                    <ChevronRight size={15} />
                                </button>
                            </div>
                        </h3>
                        <button
                            type="button"
                            className="btn-action"
                            style={{ marginLeft: 'auto' }}
                            onClick={() => void copyWorkout()}
                            aria-label={copied ? 'Workout copied' : 'Copy workout'}
                            data-tip={copied ? 'Copied' : 'Copy workout'}
                        >
                            <Copy size={12} />
                        </button>
                        {(session?.id || saved) && (
                            <span className="workout-chip" style={{ padding: '0.2rem 0.55rem' }}>
                                {saving ? 'Saving…' : 'Auto-saved'}
                            </span>
                        )}
                        {session?.id && (
                            <button
                                type="button"
                                className="btn-action"
                                onClick={handleDelete}
                                disabled={deleteSession.isPending || saving}
                                aria-label="Delete session"
                                data-tip="Delete session"
                                style={{ color: 'var(--color-danger, #ff6b6b)' }}
                            >
                                <Trash2 size={12} />
                                {deleteSession.isPending ? 'Deleting…' : 'Delete'}
                            </button>
                        )}
                    </div>
                    <div className="card-body">
                        <div className="workout-ex__field" style={{ marginBottom: '0.6rem' }}>
                            <label className="form-label" htmlFor="session-name">Session name</label>
                            <input
                                id="session-name"
                                type="text"
                                className="form-control"
                                value={sessionName}
                                placeholder="Session name"
                                onChange={event => setSessionName(event.target.value)}
                                onBlur={scheduleSave}
                            />
                        </div>
                        <div className="intensity-head">
                            <label className="form-label" htmlFor="session-actual-intensity">
                                How hard it was
                            </label>
                            <output className="intensity-readout" htmlFor="session-actual-intensity">
                                {intensity}
                                <span>/10</span>
                            </output>
                        </div>
                        <input
                            id="session-actual-intensity"
                            type="range"
                            className="intensity-slider"
                            min={1}
                            max={10}
                            value={intensity}
                            onChange={event => setIntensity(Number(event.target.value))}
                            // A slider never blurs, so `change` fires continuously
                            // while dragging. Committing on release is the only way
                            // to get one write per drag rather than one per pixel.
                            onMouseUp={scheduleSave}
                            onTouchEnd={scheduleSave}
                            onKeyUp={scheduleSave}
                        />

                        {/* The plan asked for one number; this day produced
                            another. The difference is the point of storing a
                            target at all -- without it, 7/10 is just a number
                            with nothing to be more or less than. */}
                        {delta != null && (
                            <div className={`intensity-vs intensity-vs--${delta === 0 ? 'even' : delta > 0 ? 'over' : 'under'}`}>
                                <span>
                                    Target <strong>{targetIntensity}</strong>
                                </span>
                                <span>
                                    You did <strong>{actualIntensity}</strong>
                                </span>
                                <span className="intensity-vs__delta">
                                    {delta === 0 ? 'on target' : `${delta > 0 ? '+' : ''}${delta}`}
                                </span>
                            </div>
                        )}

                        <div className="workout-ex__field" style={{ marginTop: '0.6rem' }}>
                            <label className="form-label" htmlFor="se-duration">Duration (min)</label>
                            <input
                                id="se-duration"
                                type="number"
                                min={0}
                                className="form-control"
                                value={duration}
                                placeholder="45"
                                onChange={event => setDuration(event.target.value)}
                                onBlur={scheduleSave}
                            />
                        </div>
                        <div className="workout-meter-row" style={{ marginTop: '0.85rem' }}>
                            <span>{doneCount}/{visible.length} exercises done</span>
                            {totalSets > 0 && (
                                <strong style={{ marginLeft: 'auto' }}>{totalSets} strength sets</strong>
                            )}
                        </div>
                        <div className="workout-meter">
                            <div className="workout-meter__fill" style={{ width: `${progress}%` }} />
                        </div>

                        <div className="workout-ex__field" style={{ marginTop: '0.85rem' }}>
                            <label className="form-label" htmlFor="se-notes">Notes</label>
                            <textarea
                                id="se-notes"
                                rows={3}
                                className="form-control workout-session-notes"
                                placeholder="How did it go?"
                                value={notes}
                                onChange={event => setNotes(event.target.value)}
                                onBlur={scheduleSave}
                            />
                        </div>

                    </div>
                </div>
            </div>

            {/* ---- The exercises ---- */}
            <div className="workout-mosaic__inputs">
                <div className="card">
                    <div className="card-header">
                        <h3 className="card-title">Exercises</h3>
                        <span className="semester-meta" style={{ marginLeft: 'auto' }}>
                            {visible.length} logged
                        </span>
                    </div>
                    <div className="card-body">
                        {visible.length === 0 ? (
                            <PlanPreview
                                date={date}
                                weekday={weekday}
                                onStarted={() => undefined}
                            />
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                                {visible.map(row => (
                                    <SessionRow
                                        key={row.key}
                                        row={row}
                                        weightUnit={weightUnit}
                                        onChange={next => {
                                            const nextRows = rows.map(item => item === row ? next : item);
                                            setRows(nextRows);
                                            // Ticking a row done and deleting one are
                                            // clicks, not blurs, so they save at once.
                                            // The debounce collapses a click that
                                            // follows straight into a field edit.
                                            scheduleSaveRows(nextRows);
                                        }}
                                        onCommit={scheduleSave}
                                    />
                                ))}
                            </div>
                        )}

                        <form
                            style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start', marginTop: '0.75rem' }}
                            onSubmit={event => {
                                event.preventDefault();
                                const trimmed = newName.trim();
                                if (!trimmed) return;
                                const nextRows = [
                                    ...rows,
                                    {
                                        key: draftKey(),
                                        exercise_name: trimmed,
                                        exercise_id: newExerciseId,
                                        activity_type: newType,
                                        planned: false,
                                        completed: true,
                                        sets_detail: detailToRows([], 1),
                                        cardio_segments: [],
                                    },
                                ];
                                setRows(nextRows);
                                setNewName('');
                                setNewExerciseId(null);
                                // Focus goes back to the input so several exercises can
                                // be typed in a row, and adding a row is a structural
                                // change rather than a blur, so it saves here. It goes
                                // through the same queue as everything else, which is
                                // what stops this write overlapping a pending one.
                                addInputRef.current?.querySelector('input')?.focus();
                                void handleSave(nextRows);
                            }}
                        >
                            <div ref={addInputRef} style={{ flex: 1 }}>
                            <ExerciseNameInput
                                value={newName}
                                // Typing invalidates the pick: a name that no longer
                                // matches what was chosen must not keep its id, or the
                                // log row would join to the wrong library entry.
                                onChange={value => { setNewName(value); setNewExerciseId(null); }}
                                onPick={picked => {
                                    setNewType(picked.activity_type);
                                    setNewExerciseId(picked.exercise_id ?? null);
                                }}
                                activityType={newType}
                                className="form-control"
                                placeholder="Add an exercise"
                            />
                            </div>
                        </form>

                        <div className="workout-ex__actions" style={{ marginTop: '0.85rem' }}>
                            {/* No save button. Leaving a field saves it, and the
                                daily log's Gym habit is the only thing that decides
                                whether a day counts as trained -- so there is nothing
                                left here for a button to decide. */}
                            {!saving && saved && <span className="workout-chip">saved</span>}
                            {!saving && !saved && (
                                <span className="form-label" style={{ marginLeft: 'auto' }}>
                                    changes save on their own
                                </span>
                            )}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

/** One exercise in the session: per-set inputs, or duration for cardio. */
const SessionRow: React.FC<{
    row: DraftRow;
    weightUnit: 'kg' | 'lbs';
    onChange: (next: DraftRow) => void;
    /** Leaving any input in this row saves the session. */
    onCommit?: () => void;
}> = ({ row, weightUnit, onChange, onCommit }) => {
    const hasSets = row.activity_type === 'strength';
    // The session list is intentionally compact on first render. Completion is
    // data, not an instruction to expand the editor; the user can open a row
    // when they want to enter its details.
    const [open, setOpen] = useState(false);

    return (
        <div className="collapse-card">
            <div
                className="collapse-head"
                role="button"
                tabIndex={0}
                aria-expanded={open}
                onClick={() => setOpen(current => !current)}
                onKeyDown={event => {
                    if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        setOpen(current => !current);
                    }
                }}
            >
                <span className="collapse-head__text">
                    <span className="semester-title" style={{ color: 'var(--color-light)' }}>
                        {row.exercise_name}
                    </span>
                    <span className="semester-meta">
                        {hasSets
                            ? `${row.sets_detail.length} sets`
                            : row.activity_type === 'cardio'
                                ? `${row.cardio_segments.length} segments`
                            : [row.duration_minutes ? `${row.duration_minutes} min` : null,
                                row.distance_km ? `${row.distance_km} km` : null]
                                .filter(Boolean).join(' · ') || 'cardio'}
                    </span>
                    {row.activity_type === 'cardio' && row.hr_max != null && row.hr_2_min != null && (
                        <span className={`workout-hrr ${recoveryClass(row.hr_max - row.hr_2_min)}`}>
                            HRR −{row.hr_max - row.hr_2_min} bpm
                        </span>
                    )}
                </span>
                <span className="collapse-head__right">
                    {row.planned && <span className="workout-chip">plan</span>}
                    <button
                        type="button"
                        className="btn-action"
                        style={{ padding: '0.2rem 0.35rem' }}
                        aria-label={`Remove ${row.exercise_name}`}
                        onClick={event => {
                            event.stopPropagation();
                            onChange({ ...row, exercise_name: '', completed: true });
                        }}
                    >
                        <Trash2 size={12} />
                    </button>
                    <span className="collapse-chevron" aria-hidden="true">
                        <ChevronLeft size={15} />
                    </span>
                </span>
            </div>

            {row.completed && open && (
                <div className="collapse-body">
                    {row.activity_type === 'strength' && (
                        <>
                            <SetCounter
                                count={row.sets_detail.length}
                                onChange={count => onChange({
                                    ...row,
                                    sets_detail: detailToRows(row.sets_detail, count),
                                })}
                            />
                            {/* SetTable owns its inputs, so the blur is caught on the
                                wrapper rather than on each cell. */}
                            <div onBlur={onCommit}>
                                <SetTable
                                    sets={row.sets_detail}
                                    weightUnit={weightUnit}
                                    showNumbers={false}
                                    onChange={sets => onChange({ ...row, sets_detail: sets })}
                                />
                            </div>
                        </>
                    )}
                    {row.activity_type !== 'strength' && (
                        <div className="workout-ex__grid">
                            <div className="workout-ex__field">
                                <label className="form-label" htmlFor={`sd-${row.key}`}>
                                    Duration (min)
                                </label>
                                <input
                                    id={`sd-${row.key}`}
                                    type="number"
                                    min={0}
                                    className="form-control"
                                    value={row.duration_minutes ?? ''}
                                    onChange={event => onChange({
                                        ...row,
                                        duration_minutes: parseInputNumber(event.target.value) ?? null,
                                    })}
                                    onBlur={onCommit}
                                />
                            </div>
                            {row.activity_type === 'cardio' && (
                                <>
                                    {([
                                        ['sk', 'Distance (km)', 'distance_km', 0.1],
                                        /* Segments carry their own level and speed, so the
                                           row-level pair is only shown for a single-block
                                           cardio entry. */
                                        ...(row.cardio_segments.length === 0
                                            ? [
                                                ['lv', 'Level', 'machine_level', 0.1],
                                                ['sp', 'Speed', 'machine_speed', 0.1],
                                            ] as const
                                            : []),
                                        ['sc', 'Calories', 'calories', 1],
                                        ['ha', 'Average HR', 'avg_hr', 1],
                                        ['hm', 'HR max', 'hr_max', 1],
                                        ['wa', 'Average watts', 'avg_watts', 1],
                                        ['wm', 'Maximum watts', 'max_watts', 1],
                                    ] as const).map(([id, label, field, step]) => (
                                        <div className="workout-ex__field" key={field}>
                                            <label className="form-label" htmlFor={`${id}-${row.key}`}>{label}</label>
                                            <input
                                                id={`${id}-${row.key}`}
                                                type="number"
                                                min={0}
                                                step={step}
                                                className="form-control"
                                                value={row[field] ?? ''}
                                                onChange={event => onChange({
                                                    ...row,
                                                    [field]: parseInputNumber(event.target.value) ?? null,
                                                })}
                                                onBlur={onCommit}
                                            />
                                        </div>
                                    ))}
                                </>
                            )}
                        </div>
                    )}
                    {row.activity_type === 'cardio' && (
                        <div className="workout-cardio-segments">
                            <div className="workout-cardio-segments__head">
                                <span className="form-label">Cardio segments</span>
                                <SetCounter
                                    count={row.cardio_segments.length}
                                    label="segments"
                                    min={0}
                                    onChange={count => {
                                        const segments = [...row.cardio_segments];
                                        while (segments.length < count) segments.push({ type: 'work' });
                                        onChange({ ...row, cardio_segments: segments.slice(0, count) });
                                    }}
                                />
                            </div>
                            {row.cardio_segments.map((segment, index) => (
                                <div className="workout-cardio-segment" key={`${row.key}-segment-${index}`}>
                                    <select
                                        className="form-control"
                                        value={segment.type}
                                        onChange={event => {
                                            const next = [...row.cardio_segments];
                                            next[index] = { ...segment, type: event.target.value as CardioSegmentType };
                                            onChange({ ...row, cardio_segments: next });
                                        }}
                                        onBlur={onCommit}
                                        aria-label={`Segment ${index + 1} type`}
                                    >
                                        <option value="warm-up">Warm-up</option>
                                        <option value="work">Work</option>
                                        <option value="recovery">Recovery</option>
                                        <option value="cool-down">Cool-down</option>
                                    </select>
                                    {([
                                        ['Duration', 'duration_minutes', 0.1],
                                        ['Level', 'level', 0.1],
                                        ['Speed', 'speed', 0.1],
                                        ['Avg HR', 'avg_hr', 1],
                                        ['Max HR', 'max_hr', 1],
                                    ] as const).map(([label, field, step]) => (
                                        <input
                                            key={field}
                                            type="number"
                                            min={0}
                                            step={step}
                                            className="form-control"
                                            placeholder={label}
                                            aria-label={`${label} segment ${index + 1}`}
                                            value={segment[field] ?? ''}
                                            onChange={event => {
                                                const next = [...row.cardio_segments];
                                                next[index] = { ...segment, [field]: parseInputNumber(event.target.value) };
                                                onChange({ ...row, cardio_segments: next });
                                            }}
                                            onBlur={onCommit}
                                        />
                                    ))}
                                    {segment.type === 'recovery' && ([
                                        ['Peak HR', 'peak_hr'],
                                        ['HR +1 min', 'hr_1_min'],
                                        ['HR +2 min', 'hr_2_min'],
                                    ] as const).map(([label, field]) => (
                                        <input
                                            key={field}
                                            type="number"
                                            min={0}
                                            className="form-control"
                                            placeholder={label}
                                            value={segment[field] ?? ''}
                                            onChange={event => {
                                                const next = [...row.cardio_segments];
                                                next[index] = { ...segment, [field]: parseInputNumber(event.target.value) };
                                                onChange({ ...row, cardio_segments: next });
                                            }}
                                            onBlur={onCommit}
                                        />
                                    ))}
                                    {segment.type === 'recovery' && segment.peak_hr != null && segment.hr_2_min != null && (
                                        <span className={`workout-hrr ${recoveryClass(segment.peak_hr - segment.hr_2_min)}`}>
                                            −{segment.peak_hr - segment.hr_2_min} bpm
                                        </span>
                                    )}
                                    <button type="button" className="btn-action" aria-label={`Remove segment ${index + 1}`} onClick={() => onChange({ ...row, cardio_segments: row.cardio_segments.filter((_, i) => i !== index) })}>
                                        <Trash2 size={11} />
                                    </button>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

export default SessionEditor;
