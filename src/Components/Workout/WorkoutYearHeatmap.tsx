import React, { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { LEVEL_FOR } from '../../utils/workoutSets';
import type { HeatCell, HeatWeek } from '../../utils/workoutStats';
import { formatWeight, type WeightUnit } from '../../utils/units';
import { formatDayLabel } from '../../utils/dates';

interface WorkoutYearHeatmapProps {
    weeks: HeatWeek[];
    weightUnit?: WeightUnit;
    isLoading?: boolean;
}

/**
 * Every weekday is labelled. This alternated before -- Sunday, Tuesday, Thursday,
 * Saturday only -- on the reasoning that it matched the grid's visual rhythm, but
 * it meant the row you had to identify was the row you could not identify, and
 * the labels are `aria-hidden` decoration anyway, so the cost was real and the
 * benefit was not. Monday-first, matching the rest of the workout week views.
 */
const DAY_ROWS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/* Cell sizing. The square is a fixed size and the row spreads its columns with
   `space-between`, which is what makes the grid use the whole card without the
   squares growing: leftover width becomes air between the columns rather than
   fatter days. The cap is what stops that from turning into a sparse dot grid on
   a very wide card, and the floor is what stops a square becoming a dot. */
const CELL_MIN = 5;
const CELL_MAX = 12;
/** The weekday column plus the gap after it, matching `.workout-heat__body`. */
const DAY_COL_PX = 36;
/** `--heat-gap`. The tightest the row can be; `space-between` only widens it. */
const GAP_PX = 2;
/** Below this container width the phone month view replaces the tiny year grid. */
const COMPACT_BREAKPOINT = 640;
/** Square size in the one-month phone view -- big enough to read and tap. */
const MONTH_CELL_PX = 28;

/**
 * A year of training as a git-contribution grid.
 *
 * One square per day, 53 columns of 7, Monday-first so the rows are weekdays.
 * The shade is the session's self-reported intensity bucketed into five steps,
 * all derived from --color-primary so it follows whatever accent the app wears
 * rather than being a second, fixed green.
 *
 * The grid is read-only. Hovering a square shows a styled tooltip of what the
 * day held -- the plan session's name when the day followed a named one,
 * exercises, sets, volume, duration, intensity -- and nothing here writes.
 * This replaces a click-popover with an intensity slider: a slider living
 * under the year meant a drag aimed at the calendar could quietly regrade a
 * past day, and a panel of facts does not need a dialog role. Marking a day
 * trained is the daily log's Gym habit; correcting a weight belongs in the
 * day editor.
 */

/**
 * The tooltip's fact line. Future days read as rest rather than as plans,
 * because a tooltip that says "rest day" about next Tuesday invites
 * correcting a day that has not happened.
 */
const dayFacts = (cell: HeatCell, weightUnit: WeightUnit): string[] => {
    const record = cell.record;
    if (cell.isFuture || cell.level === 0 || !record) return [];
    const facts = [
        `${record.exerciseCount} ${record.exerciseCount === 1 ? 'exercise' : 'exercises'}`,
        `${record.sets ?? 0} sets`,
    ];
    if (record.volumeKg > 0) facts.push(`${formatWeight(record.volumeKg, weightUnit, 0)} moved`);
    if (record.durationMinutes) facts.push(`${record.durationMinutes} min`);
    if (record.intensity != null) facts.push(`intensity ${record.intensity}/10`);
    return facts;
};

/** The tooltip, placed from the square's rect once mounted so its real width is used. */
interface TipState {
    cell: HeatCell;
    rect: { left: number; right: number; top: number; bottom: number; width: number; height: number };
    mode: 'hover' | 'press';
    maxWidth: number;
}

interface HeatCellViewProps {
    cell: HeatCell;
    onHover: (cell: HeatCell, element: HTMLElement) => void;
    onLeave: (cell: HeatCell) => void;
    onPress: (cell: HeatCell, element: HTMLElement) => void;
    dimmed?: boolean;
}

const HeatCellView = memo<HeatCellViewProps>(({ cell, onHover, onLeave, onPress, dimmed = false }) => (
    <span
        role="gridcell"
        className={[
            'workout-heat__cell',
            `workout-heat__cell--${LEVEL_FOR(cell.level)}`,
            cell.isToday ? 'workout-heat__cell--today' : '',
            cell.isFuture ? 'workout-heat__cell--future' : '',
            dimmed ? 'workout-heat__cell--outside' : '',
        ].filter(Boolean).join(' ')}
        style={cell.record?.activityTypes?.length
            ? {
                '--workout-heat-type': cell.record.activityTypes.length === 1
                    ? `var(--workout-${cell.record.activityTypes[0]}-color)`
                    : `linear-gradient(90deg, ${cell.record.activityTypes.map((type, index, types) => {
                        const start = Math.round(index * 100 / types.length);
                        const end = Math.round((index + 1) * 100 / types.length);
                        return `var(--workout-${type}-color) ${start}% ${end}%`;
                    }).join(', ')})`,
            } as CSSProperties
            : undefined}
        /* Pointer events, not mouse events: tapping on touch screens fires
           synthetic mouseenter right before click, which would otherwise open
           a hover tip and immediately toggle it shut on click. */
        onPointerEnter={event => {
            if (event.pointerType === 'mouse') onHover(cell, event.currentTarget);
        }}
        onPointerLeave={event => {
            if (event.pointerType === 'mouse') onLeave(cell);
        }}
        onClick={event => onPress(cell, event.currentTarget)}
        aria-label={`${formatDayLabel(cell.date)}, ${cell.level > 0
            ? `trained at intensity ${cell.record?.intensity ?? 'unknown'}`
            : 'rest day'}`}
    />
));

const WorkoutYearHeatmap: React.FC<WorkoutYearHeatmapProps> = ({
    weeks,
    weightUnit = 'kg',
    isLoading = false,
}) => {
    const trained = useMemo(
        () => weeks.reduce((total, week) => total + week.cells.reduce((n, cell) => n + (cell.level > 0 ? 1 : 0), 0), 0),
        [weeks],
    );

    const [tip, setTip] = useState<TipState | null>(null);
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const [isCompact, setIsCompact] = useState(
        () => typeof window !== 'undefined' && window.innerWidth < COMPACT_BREAKPOINT,
    );
    const [monthIndex, setMonthIndex] = useState(0);
    const touchRef = useRef<{ x: number; y: number } | null>(null);

    /* Available calendar months in the loaded year, newest first (`YYYY-MM`).
       Only months with at least one day that has already arrived -- otherwise
       the trailing week of December, which runs into early January, would make
       "next month" open January 1 before January has even happened. */
    const monthKeys = useMemo(() => {
        const keys = new Set<string>();
        for (const week of weeks) {
            for (const cell of week.cells) {
                if (!cell.isFuture) keys.add(cell.date.slice(0, 7));
            }
        }
        return [...keys].sort().reverse();
    }, [weeks]);

    const maxMonthIndex = Math.max(0, monthKeys.length - 1);
    const activeMonthIndex = Math.min(monthIndex, maxMonthIndex);
    const activeMonthKey = monthKeys[activeMonthIndex] ?? '';

    const monthLabel = useMemo(() => {
        if (!activeMonthKey) return '';
        const [year, month] = activeMonthKey.split('-').map(Number);
        return new Date(year, month - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    }, [activeMonthKey]);

    /* How many weeks to draw and how big each square is on desktop/tablet. On a
       narrow screen we show a single calendar month at large, fixed size instead
       of packing a whole year into 5px dots. */
    const [layout, setLayout] = useState(() => ({ weeks: weeks.length, cell: CELL_MIN }));

    useEffect(() => {
        const element = scrollRef.current;
        if (!element || weeks.length === 0) return;

        const solve = () => {
            const width = element.clientWidth;
            const compact = width < COMPACT_BREAKPOINT;
            setIsCompact(compact);
            if (compact) return;

            const usable = Math.max(0, width - DAY_COL_PX);
            const count = weeks.length;
            const fitAll = Math.floor((usable - GAP_PX * (count - 1)) / count);
            if (fitAll >= CELL_MIN) {
                setLayout({ weeks: count, cell: Math.min(CELL_MAX, fitAll) });
                return;
            }

            const shownWeeks = Math.max(1, Math.min(count, Math.floor((usable + GAP_PX) / (CELL_MIN + GAP_PX))));
            setLayout({ weeks: shownWeeks, cell: CELL_MIN });
        };

        solve();
        const observer = new ResizeObserver(solve);
        observer.observe(element);
        return () => observer.disconnect();
    }, [weeks.length]);

    const compactWeeks = useMemo(
        () => (activeMonthKey
            ? weeks.filter(week => week.cells.some(cell => cell.date.startsWith(activeMonthKey)))
            : []),
        [weeks, activeMonthKey],
    );

    const shown = useMemo(
        () => (isCompact ? compactWeeks : weeks.slice(-layout.weeks)),
        [isCompact, compactWeeks, weeks, layout.weeks],
    );

    const shownTrained = useMemo(
        () => shown.reduce(
            (total, week) => total + week.cells.reduce(
                (n, cell) => n + (!isCompact || !activeMonthKey || cell.date.startsWith(activeMonthKey)
                    ? (cell.level > 0 ? 1 : 0)
                    : 0),
                0,
            ),
            0,
        ),
        [shown, isCompact, activeMonthKey],
    );

    const goOlder = useCallback(() => {
        setMonthIndex(current => Math.min(maxMonthIndex, current + 1));
        setTip(null);
    }, [maxMonthIndex]);

    const goNewer = useCallback(() => {
        setMonthIndex(current => Math.max(0, current - 1));
        setTip(null);
    }, []);

    const onChartTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
        if (!isCompact) return;
        event.stopPropagation();
        if (event.touches.length !== 1) { touchRef.current = null; return; }
        const t = event.touches[0];
        touchRef.current = { x: t.clientX, y: t.clientY };
    };

    const onChartTouchEnd = (event: React.TouchEvent<HTMLDivElement>) => {
        if (!isCompact) return;
        event.stopPropagation();
        const start = touchRef.current;
        touchRef.current = null;
        const t = event.changedTouches[0];
        if (!start || !t) return;
        const dx = t.clientX - start.x;
        const dy = t.clientY - start.y;
        if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.3) return;
        if (dx < 0) goNewer();
        else goOlder();
    };

    /* One shared tooltip and memoized cells keep hovering local: changing the
       tooltip must not rerender the entire grid. Tapped squares get the tooltip
       above (or below, near the top) centred on the square and clamped inside
       the viewport; hovered squares get it beside them as before. */
    const buildTip = (cell: HeatCell, element: HTMLElement, mode: TipState['mode']): TipState => {
        const { left, right, top, bottom, width, height } = element.getBoundingClientRect();
        return {
            cell,
            rect: { left, right, top, bottom, width, height },
            mode,
            maxWidth: Math.min(240, window.innerWidth - 20),
        };
    };

    const placeTip = (node: HTMLDivElement | null) => {
        if (!node || !tip) return;
        const w = node.offsetWidth;
        const h = node.offsetHeight;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const { rect, mode } = tip;
        let left: number;
        let top: number;
        let transform: string;
        if (mode === 'press') {
            left = Math.max(10, Math.min(rect.left + rect.width / 2 - w / 2, vw - w - 10));
            if (rect.top - 8 - h >= 76) {
                top = rect.top - 8;
                transform = 'translateY(-100%)';
            } else {
                top = Math.min(rect.bottom + 8, vh - h - 76);
                transform = 'translateY(0)';
            }
        } else {
            const fitsRight = rect.right + 8 + w <= vw - 10;
            left = fitsRight ? rect.right + 8 : Math.max(10, rect.left - 8 - w);
            top = Math.min(Math.max(rect.top + rect.height / 2, 90), vh - 90);
            transform = 'translateY(-50%)';
        }
        node.style.left = `${Math.round(left)}px`;
        node.style.top = `${Math.round(top)}px`;
        node.style.transform = transform;
    };

    const showTip = useCallback((cell: HeatCell, element: HTMLElement) => {
        const nextTip = buildTip(cell, element, 'hover');
        setTip(previous => previous?.cell.date === cell.date && previous.mode === 'hover' ? previous : nextTip);
    }, []);

    const leaveTip = useCallback((cell: HeatCell) => {
        setTip(previous => previous?.mode === 'hover' && previous.cell.date === cell.date ? null : previous);
    }, []);

    const pressTip = useCallback((cell: HeatCell, element: HTMLElement) => {
        const nextTip = buildTip(cell, element, 'press');
        setTip(previous => previous?.mode === 'press' && previous.cell.date === cell.date ? null : nextTip);
    }, []);

    const hideTip = useCallback(() => setTip(null), []);

    /* A tooltip is anchored to one square's screen position, so it closes as
       soon as the page scrolls or resizes instead of floating loose. Tapping
       outside the chart dismisses a tapped-open tooltip too. */
    useEffect(() => {
        if (!tip) return;
        const onScroll = () => setTip(null);
        const onPointerDown = (event: PointerEvent) => {
            if ((event.target as Element | null)?.closest?.('.workout-heat')) return;
            setTip(null);
        };
        window.addEventListener('scroll', onScroll, { passive: true, capture: true });
        window.addEventListener('resize', onScroll, { passive: true });
        document.addEventListener('pointerdown', onPointerDown);
        return () => {
            window.removeEventListener('scroll', onScroll, { capture: true });
            window.removeEventListener('resize', onScroll);
            document.removeEventListener('pointerdown', onPointerDown);
        };
    }, [tip]);

    return (
        <div
            className={`workout-heat${isCompact ? ' workout-heat--month' : ''}`}
            data-swipe-ignore=""
            style={{
                '--heat-cell': `${isCompact ? MONTH_CELL_PX : layout.cell}px`,
                '--heat-week-count': isCompact ? shown.length : layout.weeks,
            } as CSSProperties}
            onTouchStart={onChartTouchStart}
            onTouchEnd={onChartTouchEnd}
        >
            {isCompact && (
                <div className="workout-heat__monthnav">
                    <button
                        type="button"
                        className="workout-weeknav-btn"
                        onClick={goOlder}
                        disabled={activeMonthIndex >= maxMonthIndex || !activeMonthKey}
                        aria-label="Previous month"
                    >
                        <ChevronLeft size={15} aria-hidden="true" />
                    </button>
                    <span className="workout-heat__monthnav-label">{monthLabel}</span>
                    <button
                        type="button"
                        className="workout-weeknav-btn"
                        onClick={goNewer}
                        disabled={activeMonthIndex <= 0 || !activeMonthKey}
                        aria-label="Next month"
                    >
                        <ChevronRight size={15} aria-hidden="true" />
                    </button>
                </div>
            )}
            <div className="workout-heat__scroll" ref={scrollRef}>
                {!isCompact && (
                    <div className="workout-heat__months" aria-hidden="true">
                        {shown.map((week, index) => (
                            <span className="workout-heat__month" key={week.cells[0]?.date ?? index}>
                                {week.label ?? ''}
                            </span>
                        ))}
                    </div>
                )}

                <div className="workout-heat__body">
                    <div className="workout-heat__days" aria-hidden="true">
                        {DAY_ROWS.map((label, index) => (
                            <span className="workout-heat__day" key={index}>{label}</span>
                        ))}
                    </div>

                    <div
                        className="workout-heat__weeks"
                        style={{
                            opacity: isLoading ? 0.4 : 1,
                            transition: 'opacity .2s ease',
                        }}
                        role="grid"
                        aria-label="Training activity by day"
                        onMouseLeave={hideTip}
                    >
                        {shown.map((week, weekIndex) => (
                            <div className="workout-heat__week" role="row" key={weekIndex}>
                                {week.cells.map(cell => (
                                    <HeatCellView
                                        key={cell.date}
                                        cell={cell}
                                        onHover={showTip}
                                        onLeave={leaveTip}
                                        onPress={pressTip}
                                        dimmed={Boolean(isCompact && activeMonthKey && !cell.date.startsWith(activeMonthKey))}
                                    />
                                ))}
                            </div>
                        ))}
                    </div>
                </div>
            </div>

            <div className={`workout-heat__legend${isCompact ? ' workout-heat__legend--month' : ''}`}>
                <span>{isCompact ? `${shownTrained} trained` : `${trained} trained · less`}</span>
                <span className="workout-heat__legend-scale">
                    {[0, 1, 2, 3, 4, 5].map(level => (
                        <span
                            key={level}
                            className={`workout-heat__legend-cell workout-heat__cell--${LEVEL_FOR(level)}`}
                        />
                    ))}
                    <span>more</span>
                </span>
            </div>
            <div className="workout-heat__type-legend" aria-label="Workout type colors">
                {[
                    ['strength', 'Strength'],
                    ['cardio', 'Cardio'],
                    ['mobility', 'Mobility'],
                ].map(([type, label]) => (
                    <span key={type}>
                        <i className={`workout-heat__type-dot workout-heat__type-dot--${type}`} />
                        {label}
                    </span>
                ))}
            </div>

            {/* Portalled to body: .workout-card's backdrop-filter would otherwise
                turn position:fixed into card-relative coordinates and offset
                the tooltip away from the square that opened it. */}
            {tip && createPortal(
                <div
                    ref={placeTip}
                    className="workout-heat__tip"
                    style={{ left: -9999, top: 0, maxWidth: tip.maxWidth }}
                    aria-hidden="true"
                >
                    <span className="workout-heat__tip-date">{formatDayLabel(tip.cell.date)}</span>
                    {tip.cell.isFuture || tip.cell.level === 0 || !tip.cell.record ? (
                        <span className="workout-heat__tip-rest">rest day</span>
                    ) : (
                        <>
                            {tip.cell.record.name && (
                                <span className="workout-heat__tip-name">{tip.cell.record.name}</span>
                            )}
                            <span className="workout-heat__tip-facts">
                                {dayFacts(tip.cell, weightUnit).map(fact => (
                                    <span key={fact}>{fact}</span>
                                ))}
                            </span>
                        </>
                    )}
                </div>,
                document.body,
            )}
        </div>
    );
};

export default WorkoutYearHeatmap;