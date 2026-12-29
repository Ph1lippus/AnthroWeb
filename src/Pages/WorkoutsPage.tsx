import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
    Check,
    ChevronLeft,
    ChevronRight,
    Copy,
    Dumbbell,
    Layers,
    PanelRightClose,
    PanelRightOpen,
    Plus,
    Trophy,
} from 'lucide-react';
import Title from '../Components/Title';
import Tabs, { TabPanel, type TabDefinition } from '../Components/Tabs';
import WorkoutYearHeatmap from '../Components/Workout/WorkoutYearHeatmap';
import WorkoutStatsRail from '../Components/Workout/WorkoutStatsRail';
import SessionList from '../Components/Workout/SessionList';
import SessionEditor from '../Components/Workout/SessionEditor';
import SessionCard from '../Components/Workout/SessionCard';
import RecordsPanel from '../Components/Workout/RecordsPanel';
import ExerciseLibraryPanel from '../Components/Workout/ExerciseLibraryPanel';
import TemplateCard from '../Components/Workout/TemplateCard';
import TemplateEditorModal from '../Components/Workout/TemplateEditorModal';
import SessionEditorModal from '../Components/Workout/SessionEditorModal';
import ConfirmModal from '../Components/ConfirmModal';
import LoadingSpinner from '../Components/LoadingSpinner';
import { copyTextToClipboard } from '../utils/noteExport';
import {
    useActiveTemplate,
    useWorkoutsOverview,
    useExerciseStats,
    useCreateWorkoutTemplate,
    useUpdateWorkoutTemplate,
    useDeleteWorkoutTemplate,
    useDuplicateWorkoutTemplate,
    useSetActiveTemplate,
    useWorkoutTemplate,
    useCreatePlanSession,
    useUpdatePlanSession,
    useTodaysPlanSessions,
    useDeleteLoggedSession,
    useWorkoutRealtime,
} from '../hooks/useWorkouts';
import type { SessionWithExercises } from '../services/workoutService';
import { useUserSettings } from '../hooks/useUserSettings';
import { isDateString, startOfWeek, todayString, weekRangeLabel, addDays } from '../utils/dates';
import { formatWeight } from '../utils/units';

/**
 * Four short tabs sized for a phone screen and left/right swipe navigation.
 * IDs stay stable (`templates`, `records`) so existing `?tab=` links keep working.
 */
const TABS: TabDefinition[] = [
    { id: 'today', label: 'Today' },
    { id: 'templates', label: 'Plan' },
    { id: 'records', label: 'Progress' },
    { id: 'exercises', label: 'Exercises' },
];

/**
 * Workouts, as one page.
 *
 * Two columns inside one height-locked card: the work on the left, the figures
 * on the right. Each scrolls on its own, so nothing reflows as you move down one,
 * and below 1023px every lock is released and the page itself scrolls -- nested
 * scroll areas trap content on a touch device.
 *
 * What is in each column, and why:
 *   left    a top bar whose buttons open dialogs, tabs over the three things
 *           you can do here, and the year at the end of them.
 *   right   the figures.
 *
 * Everything is URL-driven, as it was: `?day=`, `?tab=` and `?tpl=` (the dialog
 * that is open) so a state is linkable, Back closes whatever was open, and the
 * daily log's Gym link lands on the right day.
 */
const WorkoutsPage: React.FC = () => {
    const [params, setParams] = useSearchParams();
    const weightUnit = useUserSettings().settings?.weight_unit ?? 'kg';
    const [notice, setNotice] = useState<string | null>(null);
    const [mobileActionsOpen, setMobileActionsOpen] = useState(false);
    const touchStartRef = useRef<{ x: number; y: number } | null>(null);
    const mobileActionsRef = useRef<HTMLDivElement | null>(null);

    /* Tap outside or Escape closes the right-edge action sidebar. */
    useEffect(() => {
        if (!mobileActionsOpen) return;
        const onPointerDown = (event: PointerEvent) => {
            if (!mobileActionsRef.current?.contains(event.target as Node)) {
                setMobileActionsOpen(false);
            }
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setMobileActionsOpen(false);
        };
        document.addEventListener('pointerdown', onPointerDown);
        document.addEventListener('keydown', onKeyDown);
        return () => {
            document.removeEventListener('pointerdown', onPointerDown);
            document.removeEventListener('keydown', onKeyDown);
        };
    }, [mobileActionsOpen]);

    // ---- The URL, read first ----
    //
    // Everything below is derived from the query string, and several hooks need
    // values that only exist after it is parsed. Reading it up front keeps the
    // hooks together instead of interleaved with the parsing that feeds them.

    const today = todayString();
    const todayIndex = new Date().getDay();

    const dayParam = params.get('day');
    const openDay = isDateString(dayParam) ? dayParam : null;

    const tabParam = params.get('tab');
    const tab = TABS.some(t => t.id === tabParam) ? tabParam! : 'today';

    const openTemplateId = params.get('tpl');

    /* `?sess=` is the session dialog, always `<templateId>:<sessionId>` with an
       optional `:<day>` when creating one so it can pre-select the weekday. The
       session id is the literal "new" for a session that does not exist yet.
       Three states in one parameter, because a second parameter for "which
       dialog" would let the URL ask for two at once.

       The order is template first, always. It used to be written
       `new:<template>:<day>` by the caller while this read
       `<template>:<session>`, which put the string "new" where the template id
       belonged -- the lookup failed, so the dialog silently never opened. */
    const sessionParam = params.get('sess');
    const [sessionTemplateId, sessionId, sessionDay] = useMemo(() => {
        if (!sessionParam) return [null, null, null] as const;
        const [tpl, sess, day] = sessionParam.split(':');
        return [tpl || null, sess || null, day ? Number(day) : null] as const;
    }, [sessionParam]);

    /** The one place the URL changes, so the views cannot disagree about it. */
    const go = useMemo(() => (next: Record<string, string | undefined>) => {
        const merged = new URLSearchParams(params);
        for (const [key, value] of Object.entries(next)) {
            if (value === undefined) merged.delete(key);
            else merged.set(key, value);
        }
        setParams(merged, { replace: false });
        setNotice(null);
        setMobileActionsOpen(false);
    }, [params, setParams]);

    // ---- Data ----
    useWorkoutRealtime();
    const overview = useWorkoutsOverview();
    const { activeTemplate, templates } = useActiveTemplate();
    const stats = useExerciseStats(overview.sessions);

    const createTemplate = useCreateWorkoutTemplate();
    const updateTemplate = useUpdateWorkoutTemplate();
    const deleteTemplate = useDeleteWorkoutTemplate();
    const duplicateTemplate = useDuplicateWorkoutTemplate();
    const setActive = useSetActiveTemplate();
    const deleteLogged = useDeleteLoggedSession();
    const [deletingLogged, setDeletingLogged] = useState<SessionWithExercises | null>(null);

    // The session dialog needs its template, its sessions and its exercises.
    // Read straight from the id in the URL rather than looked up in the
    // `templates` array: that lookup returned null whenever the array had not
    // finished loading, and the guard below treated null as "nothing to show",
    // so the Add button appeared to do nothing at all.
    const { data: sessionBundle, isLoading: sessionBundleLoading } = useWorkoutTemplate(sessionTemplateId);
    const { data: activeTemplateBundle, isLoading: activeTemplateBundleLoading } =
        useWorkoutTemplate(activeTemplate?.id);
    const createSession = useCreatePlanSession(sessionTemplateId ?? '');
    const updateSessionMutation = useUpdatePlanSession(sessionTemplateId ?? '');

    /* Unfiltered on purpose. This used to be restricted to the active
       template's exercises, which is right for a table of the plan and wrong
       for a rail describing what you have actually trained -- an exercise you
       logged and then dropped from the template was invisible to every figure
       on the right, including the muscle groups. */
    const todayRecord = overview.days.get(today);

    const editingTemplate = templates.find(t => t.id === openTemplateId) ?? null;

    const editingSession = (() => {
        if (!sessionBundle?.template) return null;
        const found = sessionBundle.sessions.find(s => s.id === sessionId);
        return { template: sessionBundle.template, session: found ?? null };
    })();

    const { data: todaySessions = [] } = useTodaysPlanSessions(todayIndex);
    const completedTodaySessions = overview.sessions.filter(
        session => session.workout_date === today && session.completed,
    );
    const completedTodayPlanSessionIds = new Set(
        completedTodaySessions
            .filter(session => session.plan_session_id)
            .map(session => session.plan_session_id!),
    );
    const availableTodaySessions = todaySessions.filter(
        session => !completedTodayPlanSessionIds.has(session.id!),
    );
    const sortedTemplates = [...templates].sort((a, b) => Number(b.is_active) - Number(a.is_active));

    const loading = overview.isLoading && overview.sessions.length === 0;
    const completedSessions = overview.sessions.filter(s => s.completed);

    /* ---- The logged list's own two controls ----
     *
     * `weekOffset` counts back from this week, so it grows as you go into the past.
     * It is subtracted rather than added: added, the left arrow -- the one labelled
     * "Previous week" -- stepped the week *forward* in time, which is exactly the
     * opposite of what the label says and the exact opposite of the year grid below,
     * where the oldest week is on the left.
     *
     * `loggedScope` is the way out. Without it a week view is a filter with no
     * exit, and anyone looking for a session from six weeks ago has to click the
     * arrow five times to find it. */
    const [loggedOffset, setLoggedOffset] = useState(0);
    const [loggedScope, setLoggedScope] = useState<'week' | 'all'>('week');
    const loggedWeekStart = addDays(startOfWeek(today), -loggedOffset * 7);
    const loggedCount = completedSessions.filter(session =>
        session.workout_date >= loggedWeekStart && session.workout_date <= addDays(loggedWeekStart, 6)
    ).length;

    // There is deliberately no "no templates, so show one big empty card" branch
    // here. That was the page's shape when the only thing it had to say was "make
    // a template first", and it meant the most common first impression -- an
    // empty account -- was the one screen that looked nothing like every other
    // screen. A missing template is an empty state inside the layout instead.

    // ---- A single day, opened from the year grid or the session list ----
    if (openDay) {
        return (
            <>
                <Title title={`Session — ${openDay}`} />
                <div className="books-page-wrapper">
                    <div className="dashboard-section workout-section">
                        <div className="workout-card workout-card--pane">
                            <div className="workout-card__pane">
                                <SessionEditor date={openDay} onNavigate={next => go({ day: next })} />
                            </div>
                        </div>
                    </div>
                </div>
            </>
        );
    }

    const tabList: TabDefinition[] = TABS.map(t => (
        t.id === 'templates'
            ? { ...t, badge: templates.length || undefined }
            : t
    ));

    /** Tab switch via URL; swipe switches replace so Back doesn't walk every swipe. */
    const changeTab = (id: string, replace = false) => {
        const merged = new URLSearchParams(params);
        if (id === 'today') merged.delete('tab');
        else merged.set('tab', id);
        setParams(merged, { replace });
        setNotice(null);
        setMobileActionsOpen(false);
    };

    const onPanelsTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
        if (event.touches.length !== 1) { touchStartRef.current = null; return; }
        const target = event.target as HTMLElement | null;
        if (target?.closest('[data-swipe-ignore], [role="dialog"], .import-modal-overlay')) {
            touchStartRef.current = null;
            return;
        }
        // Leave horizontal swipes to any element that scrolls sideways itself.
        let node: HTMLElement | null = target;
        while (node && node !== event.currentTarget) {
            if (node.scrollWidth > node.clientWidth + 4) {
                const overflowX = window.getComputedStyle(node).overflowX;
                if (overflowX === 'auto' || overflowX === 'scroll') {
                    touchStartRef.current = null;
                    return;
                }
            }
            node = node.parentElement;
        }
        const t = event.touches[0];
        touchStartRef.current = { x: t.clientX, y: t.clientY };
    };

    const onPanelsTouchEnd = (event: React.TouchEvent<HTMLDivElement>) => {
        if (event.touches.length > 0) return;
        const start = touchStartRef.current;
        touchStartRef.current = null;
        const t = event.changedTouches[0];
        if (!start || !t) return;
        const dx = t.clientX - start.x;
        const dy = t.clientY - start.y;
        if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.4) return;

        const index = TABS.findIndex(item => item.id === tab);
        if (index < 0) return;
        const nextIndex = dx < 0
            ? Math.min(TABS.length - 1, index + 1)
            : Math.max(0, index - 1);
        if (nextIndex !== index) changeTab(TABS[nextIndex].id, true);
    };

    const handleCopyTemplate = async () => {
        if (!activeTemplateBundle) return;
        const text = JSON.stringify({
            template: {
                name: activeTemplateBundle.template.name,
                description: activeTemplateBundle.template.description,
            },
            sessions: activeTemplateBundle.sessions,
            exercises: activeTemplateBundle.exercises,
        }, null, 2);
        const copied = await copyTextToClipboard(text);
        setNotice(copied
            ? `${activeTemplateBundle.template.name} copied to clipboard.`
            : 'Could not copy the template to the clipboard.');
        setMobileActionsOpen(false);
    };

    return (
        <>
            <Title title="Workouts" />
            <div className="books-page-wrapper">
                <div className="dashboard-section workout-section">
                    <div className="workout-card">
                        {notice && (
                            <div className="workout-notice" role="status">
                                <Trophy size={13} />
                                <span>{notice}</span>
                                <button
                                    className="workout-notice__close"
                                    onClick={() => setNotice(null)}
                                >
                                    ×
                                </button>
                            </div>
                        )}

                        {/* No page subtitle. The academic page has none -- it goes from the card
                            straight to the top bar -- and the line of prose was
                            taking a fixed slice of the card's height to say
                            something the controls underneath already said. */}
                        {loading ? <LoadingSpinner /> : (
                            <div className="workout-rails">
                                {/* ---- Left: the work ---- */}
                                <div className="workout-rail workout-rail--main">
                                    <div className="workout-tabs-row">
                                        <Tabs
                                            tabs={tabList}
                                            active={tab}
                                            onChange={id => changeTab(id)}
                                            label="Workouts"
                                        />
                                    </div>

                                    <div
                                        className="workout-panels"
                                        onTouchStart={onPanelsTouchStart}
                                        onTouchEnd={onPanelsTouchEnd}
                                        onTouchCancel={() => { touchStartRef.current = null; }}
                                    >
                                        <TabPanel id="today" hidden={tab !== 'today'}>
                                            <div className="card">
                                                <div className="card-header">
                                                    <h3 className="card-title">Today's plan</h3>
                                                    <span className="semester-meta" style={{ marginLeft: 'auto' }}>
                                                        {new Date().toLocaleDateString(undefined, {
                                                            weekday: 'long',
                                                            day: 'numeric',
                                                            month: 'long',
                                                        })}
                                                    </span>
                                                </div>
                                                <div className="card-body">
                                                    {!activeTemplate ? (
                                                        /* No template is not an error state, it is the
                                                           starting position. Both doors are offered because
                                                           either alone is a dead end. */
                                                        <div className="plan-preview">
                                                            <p className="workout-empty__title" style={{ margin: 0 }}>
                                                                No active template
                                                            </p>
                                                            <p className="workout-empty__text" style={{ marginTop: '0.3rem' }}>
                                                                A template gives every day of the week its own
                                                                exercises, so starting a session fills it in and you
                                                                only change the weights. You can also skip it and just
                                                                log what you did.
                                                            </p>
                                                            <div className="plan-preview__actions">
                                                                <button
                                                                    className="btn-action btn-action--primary"
                                                                    onClick={() => go({ tpl: 'new' })}
                                                                >
                                                                    <Plus size={11} className="mr-1" />Create a template
                                                                </button>
                                                                <button
                                                                    className="btn-action"
                                                                    onClick={() => go({ day: today })}
                                                                >
                                                                    <Dumbbell size={11} className="mr-1" />Log a session
                                                                </button>
                                                            </div>
                                                        </div>
                                                    ) : todaySessions.length === 0 ? (
                                                        <div className="plan-preview">
                                                            <p className="form-label" style={{ margin: 0 }}>
                                                                Rest day today.
                                                            </p>
                                                            <p className="workout-empty__text" style={{ marginTop: '0.3rem' }}>
                                                                Recover, or log an unplanned session if you trained anyway.
                                                            </p>
                                                            <div className="plan-preview__actions">
                                                                <button
                                                                    className="btn-action btn-action--primary"
                                                                    onClick={() => go({ day: today })}
                                                                >
                                                                    <Dumbbell size={11} className="mr-1" />Log a session
                                                                </button>
                                                            </div>
                                                        </div>
                                                    ) : (
                                                        <>
                                                            {availableTodaySessions.length > 0 ? (
                                                                <div className="workout-rows">
                                                                    {availableTodaySessions.map(session => (
                                                                        <SessionCard
                                                                            key={session.id ?? `today-${session.day_of_week}-${session.position}`}
                                                                            session={session}
                                                                            exercises={activeTemplate.days.filter(
                                                                                row => row.session_id === session.id,
                                                                            )}
                                                                            templateId={activeTemplate.id ?? ''}
                                                                            isToday={true}
                                                                            onEdit={() => session.id && go({
                                                                                sess: `${activeTemplate.id}:${session.id}`,
                                                                            })}
                                                                        />
                                                                    ))}
                                                                </div>
                                                            ) : (
                                                                <p className="workout-today-done">
                                                                    <Check size={14} aria-hidden="true" />
                                                                    All planned sessions for today are done.
                                                                </p>
                                                            )}

                                                            {todayRecord && todayRecord.completed && (
                                                                <div className="workout-today-summary">
                                                                    <span>{todayRecord.exerciseCount} exercises</span>
                                                                    <span>{todayRecord.sets ?? 0} sets</span>
                                                                    {todayRecord.volumeKg > 0 && (
                                                                        <span>{formatWeight(todayRecord.volumeKg, weightUnit, 0)} volume</span>
                                                                    )}
                                                                    {todayRecord.durationMinutes ? (
                                                                        <span>{todayRecord.durationMinutes} min</span>
                                                                    ) : null}
                                                                </div>
                                                            )}

                                                            <div className="plan-preview__actions">
                                                                <button
                                                                    className="btn-action btn-action--primary"
                                                                    onClick={() => go({ day: today })}
                                                                >
                                                                    <Dumbbell size={11} className="mr-1" />
                                                                    {todayRecord?.completed
                                                                        ? 'Review session'
                                                                        : availableTodaySessions.length > 0
                                                                            ? 'Start session'
                                                                            : 'Open workout log'}
                                                                </button>
                                                            </div>
                                                        </>
                                                    )}
                                                </div>
                                            </div>

                                            {/* What you have actually done sits here rather than behind a tab
                                                of its own: "what did I do, and what am I about to do" is one
                                                question, and this is where you ask it.

                                                One header row holds all three things about the list -- what it
                                                is, which week it is showing, and how much is in it. The
                                                arrows walk backwards through weeks, matching the year grid
                                                below where the oldest week is on the left, so the left arrow
                                                always goes into the past. The label itself flips the whole
                                                list to every session in the window, because a week view with
                                                no way out is a filter rather than a control. */}
                                            <div className="card">
                                                <div className="card-header">
                                                    <h3 className="card-title">Logged</h3>
                                                    <div className="workout-weeknav">
                                                        <button
                                                            type="button"
                                                            className="workout-weeknav-btn"
                                                            onClick={() => setLoggedOffset(offset => offset + 1)}
                                                            disabled={loggedScope === 'all'}
                                                            aria-label="Previous week"
                                                            data-tip="Previous week"
                                                        >
                                                            <ChevronLeft size={14} aria-hidden="true" />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="workout-weeknav-label"
                                                            onClick={() => setLoggedScope(scope => scope === 'all' ? 'week' : 'all')}
                                                            data-tip={loggedScope === 'all' ? 'Show one week' : 'Show every session'}
                                                            aria-label={loggedScope === 'all' ? 'Show one week at a time' : 'Show every session'}
                                                        >
                                                            {loggedScope === 'all' ? 'All sessions' : weekRangeLabel(loggedWeekStart)}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="workout-weeknav-btn"
                                                            onClick={() => setLoggedOffset(offset => Math.max(0, offset - 1))}
                                                            disabled={loggedScope === 'all' || loggedOffset === 0}
                                                            aria-label="Next week"
                                                            data-tip="Next week"
                                                        >
                                                            <ChevronRight size={14} aria-hidden="true" />
                                                        </button>
                                                    </div>
                                                    <span className="workout-logged__count">
                                                        {loggedScope === 'all'
                                                            ? `${completedSessions.length} in the last year`
                                                            : `${loggedCount} session${loggedCount === 1 ? '' : 's'}`}
                                                    </span>
                                                </div>
                                                <div className="card-body">
                                                    <SessionList
                                                        sessions={completedSessions}
                                                        weekStart={loggedScope === 'all' ? null : loggedWeekStart}
                                                        weightUnit={weightUnit}
                                                        onOpen={date => go({ day: date })}
                                                        onCreate={() => go({ day: today })}
                                                        onDelete={session => setDeletingLogged(session)}
                                                    />
                                                </div>
                                            </div>
                                        </TabPanel>

                                        <TabPanel id="templates" hidden={tab !== 'templates'}>
                                            <div className="workout-plan-toolbar">
                                                <span className="semester-meta">
                                                    {activeTemplate ? `Active: ${activeTemplate.name}` : 'Weekly templates'}
                                                </span>
                                                <div className="workout-plan-toolbar__actions">
                                                    <button
                                                        type="button"
                                                        className="btn-action"
                                                        aria-label="Copy active template data"
                                                        title="Copy active template data"
                                                        disabled={!activeTemplateBundle || activeTemplateBundleLoading}
                                                        onClick={handleCopyTemplate}
                                                    >
                                                        <Copy size={12} /> Copy
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="btn-action btn-action--primary"
                                                        onClick={() => go({ tpl: 'new' })}
                                                    >
                                                        <Plus size={12} /> Add template
                                                    </button>
                                                </div>
                                            </div>
                                            {templates.length === 0 ? (
                                                <div className="card">
                                                    <div className="card-body">
                                                        <div className="academic-empty">
                                                            <Layers size={32} className="academic-empty__icon" />
                                                            <span className="academic-empty__title">No templates yet</span>
                                                            <span className="academic-empty__text">
                                                                A template is a week: each day holds its own
                                                                exercises. Starting a session copies the plan in so
                                                                you only change what you actually did.
                                                            </span>
                                                            <button
                                                                type="button"
                                                                className="btn-action"
                                                                style={{ marginTop: '0.5rem' }}
                                                                onClick={() => go({ tpl: 'new' })}
                                                            >
                                                                <Plus size={13} /> Add your first template
                                                            </button>
                                                        </div>
                                                    </div>
                                                </div>
                                            ) : (
                                                sortedTemplates.map(template => (
                                                    <TemplateCard
                                                        key={template.id}
                                                        templateId={template.id!}
                                                        /* Only the routine you actually use opens.
                                                            Sessions inside it all start closed, so
                                                            the Plan tab opens to one routine
                                                            at a time rather than every card at once. */
                                                        defaultOpen={template.is_active}
                                                        todayIndex={todayIndex}
                                                        onEdit={() => go({ tpl: template.id! })}
                                                        onEditSession={sid => go({
                                                            sess: `${template.id}:${sid}`,
                                                            tpl: undefined,
                                                        })}
                                                        onAddSession={day => go({
                                                            sess: `${template.id}:new:${day}`,
                                                            tpl: undefined,
                                                        })}
                                                    />
                                                ))
                                            )}
                                        </TabPanel>

                                        <TabPanel id="records" hidden={tab !== 'records'}>
                                            <WorkoutStatsRail
                                                days={overview.days}
                                                last7={overview.last7}
                                                last30={overview.last30}
                                                year={overview.year}
                                                streak={overview.streak}
                                                rollups={stats}
                                                weightUnit={weightUnit}
                                                collapsible
                                            />
                                            <div className="card workout-year">
                                                <div className="card-header">
                                                    <h3 className="card-title">Activity</h3>
                                                    <span className="semester-meta" style={{ marginLeft: 'auto' }}>
                                                        tap or hover a square
                                                    </span>
                                                </div>
                                                <div className="card-body">
                                                    <WorkoutYearHeatmap
                                                        weeks={overview.weeks}
                                                        isLoading={overview.isLoading}
                                                        weightUnit={weightUnit}
                                                    />
                                                </div>
                                            </div>
                                            <RecordsPanel />
                                        </TabPanel>
                                        <TabPanel id="exercises" hidden={tab !== 'exercises'}>
                                            <ExerciseLibraryPanel />
                                        </TabPanel>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>

                    {/* `tpl=new` opens the dialog in create mode; anything else is a
                        template id. An unknown id opens create rather than an empty
                        form, because the URL is editable. */}
                    {openTemplateId !== null && (
                        <TemplateEditorModal
                            key={openTemplateId || 'new'}
                            template={editingTemplate}
                            exerciseCount={editingTemplate?.days.length ?? 0}
                            busy={createTemplate.isPending || updateTemplate.isPending}
                            onClose={() => go({ tpl: undefined })}
                            onSubmit={async input => {
                                if (editingTemplate) {
                                    await updateTemplate.mutateAsync({ id: editingTemplate.id!, updates: input });
                                    go({ tpl: undefined });
                                    return;
                                }

                                const created = await createTemplate.mutateAsync(input);
                                // The first template you make is the one you meant,
                                // so it becomes the active one rather than leaving
                                // every day with no plan and an "activate this"
                                // button to find.
                                if (created.id && !activeTemplate) {
                                    setActive.mutate(created.id);
                                }
                                // Straight to it. An empty template is a form with
                                // nothing in it, and sending someone back to the
                                // Today tab to realise that is a wasted step.
                                go({ tpl: undefined, tab: 'templates' });
                            }}
                            onDelete={editingTemplate ? async () => {
                                await deleteTemplate.mutateAsync(editingTemplate.id!);
                                go({ tpl: undefined });
                            } : undefined}
                            onDuplicate={editingTemplate ? async () => {
                                const copy = await duplicateTemplate.mutateAsync(editingTemplate.id!);
                                go({ tpl: copy?.id ?? undefined });
                            } : undefined}
                            onSetActive={editingTemplate && !editingTemplate.is_active ? () => {
                                setActive.mutate(editingTemplate.id!);
                                setNotice(`${editingTemplate.name} is now your active template.`);
                                go({ tpl: undefined });
                            } : undefined}
                        />
                    )}

                    {/* The session dialog. `sess=new:<template>:<day>` creates and
                        leaves the card open so the exercises can be added straight
                        away; anything else edits that session. */}
                    {/* Anything in `sess` opens the dialog. If the template cannot be resolved the
                        dialog says so rather than vanishing, because a button that
                        silently does nothing is worse than a wrong one. */}
                    {sessionParam !== null && (
                        !sessionBundleLoading && !editingSession ? (
                            <div className="import-modal-overlay" onClick={() => go({ sess: undefined })}>
                                <div className="import-modal-card" onClick={event => event.stopPropagation()}>
                                    <h3>That template is gone</h3>
                                    <div className="flex gap-2 justify-end mt-5">
                                        <button
                                            type="button"
                                            className="btn-form-submit"
                                            onClick={() => go({ sess: undefined })}
                                        >
                                            Close
                                        </button>
                                    </div>
                                </div>
                            </div>
                        ) : editingSession ? (
                        <SessionEditorModal
                            key={sessionParam}
                            session={editingSession.session}
                            defaultDay={sessionDay ?? todayIndex}
                            busy={createSession.isPending || updateSessionMutation.isPending}
                            onClose={() => go({ sess: undefined })}
                            onSubmit={async input => {
                                if (editingSession.session?.id) {
                                    await updateSessionMutation.mutateAsync({
                                        id: editingSession.session.id,
                                        updates: input,
                                    });
                                } else {
                                    await createSession.mutateAsync(input);
                                }
                                go({ sess: undefined });
                            }}
                        />
                        ) : null
                    )}
                </div>
            </div>
            <div
                ref={mobileActionsRef}
                className={`workout-mobile-actions${mobileActionsOpen ? ' workout-mobile-actions--open' : ''}`}
            >
                {mobileActionsOpen ? (
                    <>
                        <div className="workout-mobile-actions__rail" role="group" aria-label="Workout actions">
                            <button
                                type="button"
                                className="workout-mobile-actions__btn"
                                aria-label="Add template"
                                title="Add template"
                                onClick={() => {
                                    setMobileActionsOpen(false);
                                    go({ tpl: 'new' });
                                }}
                            >
                                <Plus size={20} aria-hidden="true" />
                            </button>
                            <button
                                type="button"
                                className="workout-mobile-actions__btn"
                                aria-label={activeTemplate ? `Copy ${activeTemplate.name} template data` : 'Copy template data'}
                                title={activeTemplate ? `Copy ${activeTemplate.name}` : 'Create a template before copying it'}
                                disabled={!activeTemplateBundle || activeTemplateBundleLoading}
                                onClick={handleCopyTemplate}
                            >
                                <Copy size={20} aria-hidden="true" />
                            </button>
                        </div>
                        <div className="workout-mobile-actions__divider" aria-hidden="true" />
                        <button
                            type="button"
                            className="workout-mobile-actions__close"
                            aria-label="Close workout actions"
                            aria-expanded={true}
                            title="Close sidebar"
                            onClick={() => setMobileActionsOpen(false)}
                        >
                            <PanelRightClose size={19} aria-hidden="true" />
                        </button>
                    </>
                ) : (
                    <button
                        type="button"
                        className="workout-mobile-actions__handle"
                        aria-label="Open workout actions"
                        aria-expanded={false}
                        title="Workout actions"
                        onClick={() => setMobileActionsOpen(true)}
                    >
                        <PanelRightOpen size={18} aria-hidden="true" />
                    </button>
                )}
            </div>

            <ConfirmModal
                open={deletingLogged !== null}
                title="Delete logged session?"
                confirmLabel="Delete"
                danger
                busy={deleteLogged.isPending}
                onCancel={() => setDeletingLogged(null)}
                onConfirm={async () => {
                    if (!deletingLogged?.id) return;
                    await deleteLogged.mutateAsync({
                        sessionId: deletingLogged.id,
                        date: deletingLogged.workout_date,
                    });
                    setDeletingLogged(null);
                }}
            />
        </>
    );
};

export default WorkoutsPage;
