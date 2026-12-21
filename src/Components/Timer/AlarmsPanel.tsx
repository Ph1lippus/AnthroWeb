import React, { useEffect, useRef, useState } from 'react';
import { Plus, SquarePen, Trash2, X } from 'lucide-react';
import {
    DAY_LABELS,
    describeAlarmDays,
    formatAlarmTime,
    formatUntil,
    nextAlarmFire,
} from '../../utils/timerMath';
import type { AlarmDraft, TimerAlarm } from '../../services/timerService';

/** The days a new alarm starts on: a working week, which is the common case. */
const DEFAULT_DAYS = [1, 2, 3, 4, 5];

// Re-exported so the page can import the draft type from wherever it is already
// importing the panel, rather than reaching into the service for a shape it never
// constructs itself.
export type { AlarmDraft };

interface AlarmsPanelProps {
    /**
     * Returns the row that was written. Auto-save needs its id so the first edit
     * of a new alarm updates that row instead of creating a second one.
     */
    onCreate: (alarm: AlarmDraft) => Promise<TimerAlarm>;
    onUpdate: (id: string, alarm: AlarmDraft) => void;
    onDelete: (id: string) => void;
    onToggle: (id: string, enabled: boolean) => void;
    busy: boolean;
    /** Now, so the countdown on each row reuses the page's tick. */
    now: number;
    alarms: TimerAlarm[];
}

type AlarmFormValues = {
    label: string;
    time: string;
    days: number[];
};

type SaveTarget = { mode: 'new' } | { mode: 'edit'; id: string };

/** Long enough to let a typed label settle, short enough to feel immediate. */
const AUTOSAVE_DELAY_MS = 300;

const toInput = (hour: number, minute: number) =>
    `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

/**
 * `HH:MM` to a pair, clamped rather than rejected.
 *
 * Typing "7:99" means 07:59. Refusing the keystroke instead would leave the field
 * stuck on the last good character with no message, which is the more confusing
 * of the two behaviours -- the user cannot tell a rejected digit from a dropped
 * one.
 */
function parseTime(raw: string): { hour: number; minute: number } {
    const clean = raw.replace(/\D/g, '').slice(0, 4);
    const hour = Math.min(23, parseInt(clean.slice(0, 2) || '0', 10) || 0);
    const minute = Math.min(59, parseInt(clean.slice(2, 4) || '0', 10) || 0);
    return { hour, minute };
}

/** Weekday order starting on Monday, because that is how a week reads. */
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

const toggleDay = (list: number[], day: number) =>
    list.includes(day) ? list.filter(d => d !== day) : [...list, day];

/**
 * The shared add/edit form.
 *
 * There is deliberately no Save or Cancel: every control writes through the
 * panel's debounced auto-save, so the form is a live view of the alarm rather
 * than a pending draft. The only button here closes the editor, which leaves
 * whatever was already typed in place.
 */
const AlarmForm: React.FC<{
    idPrefix: string;
    values: AlarmFormValues;
    onChange: (next: AlarmFormValues) => void;
    onClose: () => void;
    busy: boolean;
    heading: string;
}> = ({ idPrefix, values, onChange, onClose, busy, heading }) => {
    const { label, time, days } = values;
    const patch = (next: Partial<AlarmFormValues>) => onChange({ ...values, ...next });

    return (
        <div className="timer-alarm-form">
            <div className="timer-alarm-form__head">
                <span>{heading}</span>
                <span className="timer-alarm-form__status">
                    {busy ? 'Saving…' : 'Saves as you type'}
                </span>
                <button
                    type="button"
                    className="book-action-btn"
                    onClick={onClose}
                    data-tip="Close editor"
                    aria-label={`Close ${heading.toLowerCase()} editor`}
                >
                    <X />
                </button>
            </div>

            <div className="timer-field-grid" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)' }}>
                <div className="timer-field">
                    <label className="form-label" htmlFor={`${idPrefix}-label`}>Label</label>
                    <input
                        id={`${idPrefix}-label`}
                        className="form-control"
                        value={label}
                        maxLength={40}
                        onChange={event => patch({ label: event.target.value })}
                    />
                </div>
                <div className="timer-field">
                    <label className="form-label" htmlFor={`${idPrefix}-time`}>Time</label>
                    <input
                        id={`${idPrefix}-time`}
                        className="form-control"
                        value={time}
                        inputMode="numeric"
                        placeholder="07:30"
                        onChange={event => patch({ time: event.target.value.replace(/[^\d:]/g, '').slice(0, 5) })}
                    />
                </div>
            </div>

            {/*
                Whether this alarm repeats, as a choice rather than as an absence.

                The data has always supported a one-shot -- an empty day list is a single
                firing, and `nextAlarmFire` reads it that way -- but the only way to get
                one was to click all seven days off, which is a thing you cannot tell you
                have done. A caption reading "Once" under seven unlit buttons is not a
                control, and "what if I don't want it to repeat" was a question the form
                could not be asked.

                So the two cases are named and picking one is a single tap. The day picker
                only appears when repeating, because seven buttons nobody was asked to
                use are clutter next to a choice they did make.
            */}
            <div className="timer-field" style={{ marginTop: '0.6rem' }}>
                <span className="form-label" id={`${idPrefix}-repeat-label`}>Repeats</span>
                <div className="timer-chips" role="group" aria-labelledby={`${idPrefix}-repeat-label`}>
                    <button
                        type="button"
                        className={`timer-chip${days.length > 0 ? ' timer-chip--on' : ''}`}
                        onClick={() => patch({ days: days.length > 0 ? days : [...DEFAULT_DAYS] })}
                        aria-pressed={days.length > 0}
                    >
                        Every week
                    </button>
                    <button
                        type="button"
                        className={`timer-chip${days.length === 0 ? ' timer-chip--on' : ''}`}
                        onClick={() => patch({ days: [] })}
                        aria-pressed={days.length === 0}
                    >
                        Once
                    </button>
                </div>

                {days.length > 0 ? (
                    <>
                        <div
                            className="timer-days"
                            role="group"
                            aria-labelledby={`${idPrefix}-repeat-label`}
                            style={{ marginTop: '0.45rem' }}
                        >
                            {WEEKDAY_ORDER.map(day => (
                                <button
                                    key={day}
                                    type="button"
                                    className={`timer-day${days.includes(day) ? ' timer-day--on' : ''}`}
                                    onClick={() => patch({ days: toggleDay(days, day) })}
                                    aria-pressed={days.includes(day)}
                                    aria-label={DAY_LABELS[day]}
                                >
                                    {DAY_LABELS[day].slice(0, 2)}
                                </button>
                            ))}
                        </div>
                        <span className="timer-empty-hint" style={{ textAlign: 'left', padding: '0.3rem 0 0' }}>
                            {describeAlarmDays(days)}
                        </span>
                    </>
                ) : (
                    // Spelled out, because "once" has to say what once means.
                    <span className="timer-empty-hint" style={{ textAlign: 'left', padding: '0.3rem 0 0' }}>
                        Fires once, at the next time it comes round.
                    </span>
                )}
            </div>
        </div>
    );
};

/**
 * Alarms: a time, the days it repeats on, and whether it is on.
 *
 * Each row shows how long until it next goes off, recomputed from a `now` the
 * page already ticks. That number is the reason to sort by next occurrence rather
 * than by creation: the row somebody cares about is always nearest the top, and
 * "in 7h 20m" answers "do I need to worry" without opening anything. Alarms that
 * are off sort below the enabled ones, so the list leads with what will actually
 * ring.
 */
const AlarmsPanel: React.FC<AlarmsPanelProps> = ({
    alarms, onCreate, onUpdate, onDelete, onToggle, busy, now,
}) => {
    const [adding, setAdding] = useState(false);
    const [newDraft, setNewDraft] = useState<AlarmFormValues>({
        label: 'Alarm', time: '07:30', days: [...DEFAULT_DAYS],
    });
    const [editing, setEditing] = useState<{ id: string; draft: AlarmFormValues } | null>(null);

    // The debounce lives in refs rather than in an effect: the page re-renders
    // every second for its countdown, and an effect keyed on the callbacks would
    // keep clearing the timer before it could fire.
    const saveTimer = useRef<number | null>(null);
    const pending = useRef<{ target: SaveTarget; draft: AlarmFormValues } | null>(null);
    const lastSignature = useRef('');
    const newAlarmId = useRef<string | null>(null);
    const creating = useRef(false);
    const queuedDraft = useRef<AlarmFormValues | null>(null);

    useEffect(() => () => {
        if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    }, []);

    const draftToPayload = (draft: AlarmFormValues, enabled: boolean): AlarmDraft => {
        const { hour, minute } = parseTime(draft.time);
        return {
            label: draft.label.trim() || 'Alarm',
            hour,
            minute,
            days: draft.days,
            enabled,
        };
    };

    const write = (target: SaveTarget, draft: AlarmFormValues) => {
        if (target.mode === 'edit') {
            // `enabled` is preserved rather than reset. The switch on the row is
            // what turns an alarm off; opening the editor and typing is not an
            // instruction to switch it back on.
            const existing = alarms.find(alarm => alarm.id === target.id);
            onUpdate(target.id, draftToPayload(draft, existing?.enabled ?? true));
            return;
        }

        const payload = draftToPayload(draft, true);
        if (newAlarmId.current) {
            onUpdate(newAlarmId.current, payload);
            return;
        }
        if (creating.current) {
            // The create is still in flight. Remember the newest values so the
            // response can update the row once its id is known.
            queuedDraft.current = draft;
            return;
        }

        creating.current = true;
        void onCreate(payload)
            .then(created => {
                creating.current = false;
                if (created?.id) {
                    newAlarmId.current = created.id;
                    const queued = queuedDraft.current;
                    queuedDraft.current = null;
                    if (queued) write(target, queued);
                }
            })
            .catch(() => { creating.current = false; });
    };

    const clearPending = () => {
        if (saveTimer.current !== null) {
            window.clearTimeout(saveTimer.current);
            saveTimer.current = null;
        }
        pending.current = null;
        lastSignature.current = '';
    };

    /** Flush a keystroke that has not reached its debounce yet. */
    const flushPending = () => {
        if (saveTimer.current === null || !pending.current) return;
        window.clearTimeout(saveTimer.current);
        saveTimer.current = null;
        const { target, draft } = pending.current;
        pending.current = null;
        lastSignature.current = '';
        write(target, draft);
    };

    const scheduleWrite = (target: SaveTarget, draft: AlarmFormValues) => {
        const signature = `${target.mode === 'edit' ? target.id : 'new'}:${JSON.stringify(draft)}`;
        if (signature === lastSignature.current) return;
        lastSignature.current = signature;
        pending.current = { target, draft };
        if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
        saveTimer.current = window.setTimeout(() => {
            saveTimer.current = null;
            const next = pending.current;
            pending.current = null;
            if (next) write(next.target, next.draft);
        }, AUTOSAVE_DELAY_MS);
    };

    const closeAdd = () => {
        flushPending();
        setAdding(false);
        newAlarmId.current = null;
        queuedDraft.current = null;
        clearPending();
    };

    const closeEdit = () => {
        flushPending();
        setEditing(null);
        clearPending();
    };

    const startAdd = () => {
        flushPending();
        setEditing(null);
        setAdding(true);
        setNewDraft({ label: 'Alarm', time: '07:30', days: [...DEFAULT_DAYS] });
        newAlarmId.current = null;
        queuedDraft.current = null;
        clearPending();
    };

    const startEdit = (alarm: TimerAlarm) => {
        flushPending();
        setAdding(false);
        setEditing({
            id: alarm.id,
            draft: {
                label: alarm.label,
                time: toInput(alarm.hour, alarm.minute),
                days: alarm.days_of_week,
            },
        });
        clearPending();
    };

    /** Adapt a row to the shape the scheduler works with. */
    const schedulable = (alarm: TimerAlarm) => ({
        hour: alarm.hour,
        minute: alarm.minute,
        days: alarm.days_of_week,
    });

    const sorted = [...alarms].sort((a, b) => {
        if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
        return nextAlarmFire(schedulable(a), new Date(now)).getTime()
            - nextAlarmFire(schedulable(b), new Date(now)).getTime();
    });

    return (
        <React.Fragment>
            {/* The same header the other three containers use, so this one is a
                card rather than a panel nested inside a card.

                It used to open a `.timer-block` with its own titled header, which
                meant the alarms card was a container inside a container, and the
                title was set at `0.7rem` against the `0.75rem` the other cards use
                -- so the one card that was not the same size as its neighbours was
                also the one that did not look like them. The Daily Log's
                `.card-header` / `.card-title` are what the other containers are
                built from, so this uses them too. */}
            <div className="card-header">
                <h3 className="card-title">Alarms</h3>
                <button
                    type="button"
                    className="book-action-btn"
                    onClick={() => (adding ? closeAdd() : startAdd())}
                    data-tip={adding ? 'Cancel' : 'Add an alarm'}
                    aria-label={adding ? 'Cancel adding an alarm' : 'Add an alarm'}
                >
                    {adding ? <X /> : <Plus />}
                </button>
            </div>

            <div className="card-body">
                {adding && (
                    <div style={{ marginBottom: '0.85rem' }}>
                        <AlarmForm
                            idPrefix="alarm-new"
                            values={newDraft}
                            onChange={next => {
                                setNewDraft(next);
                                scheduleWrite({ mode: 'new' }, next);
                            }}
                            onClose={closeAdd}
                            busy={busy}
                            heading="New alarm"
                        />
                    </div>
                )}

                {sorted.length === 0 && !adding ? (
                    /* Short, and it points at the thing that fixes it. The old line was
                       a sentence of advice about waking up, which is a pleasant thing to
                       read once and no help at all when you are looking for the button
                       that adds an alarm. */
                    <p className="timer-empty-hint" style={{ textAlign: 'left' }}>
                        No alarms set. Use the + above to add one.
                    </p>
                ) : (
                    sorted.map(alarm => (
                        <div
                            key={alarm.id}
                            className={`timer-alarm-row${alarm.enabled ? '' : ' timer-alarm-row--off'}${editing?.id === alarm.id ? ' timer-alarm-row--editing' : ''}`}
                        >
                            {editing?.id === alarm.id ? (
                                <AlarmForm
                                    idPrefix={`alarm-${alarm.id}`}
                                    values={editing.draft}
                                    onChange={next => {
                                        setEditing({ id: alarm.id, draft: next });
                                        scheduleWrite({ mode: 'edit', id: alarm.id }, next);
                                    }}
                                    onClose={closeEdit}
                                    busy={busy}
                                    heading={`Edit ${alarm.label}`}
                                />
                            ) : (
                                <>
                                    {/* Left: the time is the headline and the label is
                                        the context under it. Stacked so the time is the
                                        thing the eye finds first. */}
                                    <div className="timer-alarm-row__main">
                                        <span className="timer-row__clock">
                                            {formatAlarmTime(alarm.hour, alarm.minute)}
                                        </span>
                                        <span className="timer-alarm-row__label">{alarm.label}</span>
                                        <span className="timer-alarm-row__days">
                                            {describeAlarmDays(alarm.days_of_week)}
                                            {!alarm.enabled && ' · Paused'}
                                        </span>
                                    </div>

                                    {/* Right: when it next goes off, then the controls,
                                        as one centred group. This is the whole fix for
                                        the alignment: `.course-head` aligned its cells
                                        to `flex-start`, so a switch on the right lined
                                        up with the top of a three-line left side. */}
                                    <div className="timer-alarm-row__right">
                                        <span className={`timer-row__when${alarm.enabled ? '' : ' timer-row__when--off'}`}>
                                            {alarm.enabled
                                                ? formatUntil(nextAlarmFire(schedulable(alarm), new Date(now)).getTime() - now)
                                                : 'Paused'}
                                        </span>
                                        <div className="timer-alarm-row__actions">
                                            <button
                                                type="button"
                                                role="switch"
                                                aria-checked={alarm.enabled}
                                                aria-label={`${alarm.enabled ? 'Turn off' : 'Turn on'} ${alarm.label}`}
                                                className={`timer-switch${alarm.enabled ? ' timer-switch--on' : ''}`}
                                                onClick={() => onToggle(alarm.id, !alarm.enabled)}
                                                data-tip={alarm.enabled ? 'Turn off' : 'Turn on'}
                                            />
                                            <button
                                                type="button"
                                                className="book-action-btn"
                                                onClick={() => startEdit(alarm)}
                                                data-tip="Edit alarm"
                                                aria-label={`Edit ${alarm.label}`}
                                            >
                                                <SquarePen />
                                            </button>
                                            <button
                                                type="button"
                                                className="book-action-btn book-action-btn--danger"
                                                onClick={() => onDelete(alarm.id)}
                                                data-tip="Delete alarm"
                                                aria-label={`Delete ${alarm.label}`}
                                            >
                                                <Trash2 />
                                            </button>
                                        </div>
                                    </div>
                                </>
                            )}
                        </div>
                    ))
                )}
            </div>
        </React.Fragment>
    );
};

export default AlarmsPanel;
