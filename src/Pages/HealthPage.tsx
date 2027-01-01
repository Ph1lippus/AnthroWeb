import React, { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
    Check, ChevronLeft, ChevronRight, SkipForward, Trash2, X,
} from 'lucide-react';
import Title from '../Components/Title';
import Tabs, { TabPanel } from '../Components/Tabs';
import ScoreCard from '../Components/DailyLog/ScoreCard';
import type { BreakdownChip, BreakdownGroup } from '../Components/DailyLog/BreakdownPanel';
import { useHealth } from '../hooks/useHealth';
import { useConfirmModal } from '../hooks/useConfirmModal';
import { useNotice } from '../Components/Feedback/useNotice';
import {
    deleteMedication, deleteMedicationLog, deleteMedicationSchedule, deletePainEntry,
    markDose, saveMedication, saveMedicationSchedule, savePainEntry,
} from '../services/healthService';
import type {
    Medication, MedicationKind, PainDepth, PainEntry,
} from '../services/healthService';
import { PAIN_TYPES } from '../services/healthService';
import {
    adherenceRate, ADHERENCE_WINDOW_DAYS, dueDosesForDate, isoDate, unscheduledLogsForDate,
} from '../utils/health';
import type { DoseStatus } from '../utils/health';
import { healthScoreFor } from '../utils/healthScore';
import { BODY_REGIONS, regionLabel } from '../utils/bodyMap';
import { getScoreColor } from '../utils/dailyScoring';
import { addDays, todayString } from '../utils/dates';
import { queryKeys } from '../utils/queryKeys';

const WEEKDAYS = [
    { value: 1, label: 'M' },
    { value: 2, label: 'T' },
    { value: 3, label: 'W' },
    { value: 4, label: 'T' },
    { value: 5, label: 'F' },
    { value: 6, label: 'S' },
    { value: 7, label: 'S' },
];

const DEPTHS: Array<{ value: PainDepth; label: string }> = [
    { value: 'superficial', label: 'Superficial' },
    { value: 'moderate', label: 'Moderate' },
    { value: 'deep', label: 'Deep' },
];

const STATUS_LABEL: Record<DoseStatus, string> = {
    taken: 'Taken',
    skipped: 'Skipped',
    missed: 'Missed',
    pending: 'Due',
};

const statusColor = (status: DoseStatus): string | undefined => {
    if (status === 'taken') return getScoreColor(100);
    if (status === 'skipped') return getScoreColor(50);
    if (status === 'missed') return getScoreColor(0);
    return undefined;
};

const blankMedication = (): Medication => ({
    kind: 'medication',
    name: '',
    dose_amount: null,
    dose_unit: 'mg',
    form: null,
    is_active: true,
});

type PainDraft = {
    date: string;
    time: string;
    intensity: number;
    depth: PainDepth | '';
    regions: string[];
    types: string[];
    duration: string;
    triggers: string;
    description: string;
};

const blankPain = (): PainDraft => ({
    date: todayString(),
    time: '',
    intensity: 5,
    depth: '',
    regions: [],
    types: [],
    duration: '',
    triggers: '',
    description: '',
});

const clock = (date: Date): string =>
    date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Local date + time, so display order and sort order agree across time zones. */
const localStamp = (date: Date): string =>
    `${isoDate(date)}T${date.toTimeString().slice(0, 8)}`;

type HistoryDose = {
    key: string;
    /** Present only for recorded doses; derived "missed" entries have no row to delete. */
    logId?: string;
    date: string;
    time: string | null;
    name: string;
    dose: string | null;
    status: DoseStatus;
    sortKey: string;
};

const HealthPage: React.FC = () => {
    const today = todayString();
    const queryClient = useQueryClient();
    const { showConfirm } = useConfirmModal();
    const { notify } = useNotice();
    const { medications, schedules, logs, pain, isLoading } = useHealth();
    const [busy, setBusy] = useState(false);

    const [medDraft, setMedDraft] = useState<Medication>(blankMedication());
    const [medScheduleTime, setMedScheduleTime] = useState('');
    const [medScheduleDays, setMedScheduleDays] = useState<number[]>([1, 2, 3, 4, 5, 6, 7]);
    const [scheduleTime, setScheduleTime] = useState<Record<string, string>>({});
    const [scheduleDays, setScheduleDays] = useState<Record<string, number[]>>({});

    const [adHocId, setAdHocId] = useState('');
    const [painDraft, setPainDraft] = useState<PainDraft>(blankPain());

    /** 0 is the seven days ending today; each arrow moves a whole week back. */
    const [historyWeek, setHistoryWeek] = useState(0);
    const [historyTab, setHistoryTab] = useState<'meds' | 'pain'>('meds');

    const doses = useMemo(
        () => dueDosesForDate(medications, schedules, logs, today),
        [medications, schedules, logs, today],
    );

    const unscheduledToday = useMemo(
        () => unscheduledLogsForDate(logs, today),
        [logs, today],
    );

    const medNameById = useMemo(
        () => new Map(medications.map(medication => [medication.id, medication.name])),
        [medications],
    );

    const painToday = useMemo(
        () => pain.filter(entry => entry.pain_date === today),
        [pain, today],
    );

    const adherence = useMemo(
        () => adherenceRate(medications, schedules, logs),
        [medications, schedules, logs],
    );

    const score = useMemo(
        () => healthScoreFor(
            doses, painToday, adherence,
            unscheduledToday.filter(log => log.status === 'taken').length,
        ),
        [doses, painToday, adherence, unscheduledToday],
    );

    const groups = useMemo<BreakdownGroup[]>(() => {
        const doseChips: BreakdownChip[] = [
            ...doses.map(dose => {
                const tone: 'value' | 'missing' = dose.status === 'pending' ? 'missing' : 'value';
                return {
                    key: `${dose.schedule.id}-${dose.dueIso}`,
                    label: `${clock(dose.dueAt)} ${dose.medication.name}`,
                    value: STATUS_LABEL[dose.status],
                    tone,
                    color: statusColor(dose.status),
                };
            }),
            ...unscheduledToday.map(log => {
                const tone: 'value' | 'missing' = log.status === 'taken' ? 'value' : 'missing';
                return {
                    key: `ad-hoc-${log.id ?? `${log.medication_id}-${log.taken_at ?? ''}`}`,
                    label: `${clock(new Date(log.taken_at ?? log.scheduled_for ?? `${today}T00:00:00`))} ${medNameById.get(log.medication_id) ?? 'Medication'}`,
                    value: STATUS_LABEL[log.status],
                    tone,
                    color: statusColor(log.status),
                };
            }),
        ];
        const handled = doses.filter(dose => dose.status !== 'pending').length
            + unscheduledToday.length;

        const painChips: BreakdownChip[] = painToday.map(entry => ({
            key: entry.id ?? `${entry.pain_date}-${entry.pain_time ?? ''}-${entry.intensity}`,
            label: entry.regions.length ? entry.regions.map(regionLabel).join(', ') : 'Pain',
            value: `${entry.intensity}/10`,
            tone: 'value',
            color: getScoreColor(100 - entry.intensity * 10),
        }));

        return [
            {
                key: 'doses',
                title: 'Doses',
                count: `${handled}/${doseChips.length}`,
                chips: doseChips.length
                    ? doseChips
                    : [{ key: 'doses-none', label: 'No doses due', value: '-', tone: 'missing' }],
            },
            {
                key: 'pain',
                title: 'Pain today',
                count: `${painToday.length}`,
                chips: painChips.length
                    ? painChips
                    : [{ key: 'pain-none', label: 'No pain logged', value: '-', tone: 'missing' }],
            },
            {
                key: 'adherence',
                title: 'Adherence',
                count: `${ADHERENCE_WINDOW_DAYS} days`,
                chips: adherence == null
                    ? [{ key: 'adherence-none', label: 'Taken on time', value: '-', tone: 'missing' }]
                    : [{
                        key: 'adherence',
                        label: 'Taken on time',
                        value: `${Math.round(adherence * 100)}%`,
                        tone: 'value',
                        color: getScoreColor(Math.round(adherence * 100)),
                    }],
            },
        ];
    }, [doses, unscheduledToday, medNameById, painToday, adherence, today]);

    const dateLabel = useMemo(
        () => new Date(`${today}T00:00:00`).toLocaleDateString('en-US', {
            weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
        }),
        [today],
    );

    // The history card is a rolling seven days rather than an unbounded list.
    // `addDays` works on local calendar dates, so the strip cannot drift across
    // a daylight-saving boundary the way millisecond arithmetic would.
    const historyDays = useMemo(
        () => Array.from({ length: 7 }, (_, index) => addDays(today, -6 - historyWeek * 7 + index)),
        [today, historyWeek],
    );
    const historyPain = useMemo(
        () => pain
            .filter(entry => historyDays.includes(entry.pain_date))
            .sort((a, b) => `${b.pain_date}${b.pain_time ?? ''}`.localeCompare(`${a.pain_date}${a.pain_time ?? ''}`)),
        [pain, historyDays],
    );

    // Every recorded dose in the selected week (including now-inactive medications
    // and ad-hoc doses), plus scheduled doses that went unlogged and are therefore
    // missed. Missed is derived, never stored -- see utils/health.ts.
    const historyDoses = useMemo<HistoryDose[]>(() => {
        const days = new Set(historyDays);
        const entries: HistoryDose[] = [];

        for (const log of logs) {
            const instant = log.scheduled_for ?? log.taken_at;
            if (!instant) continue;
            const at = new Date(instant);
            if (Number.isNaN(at.getTime())) continue;
            const date = isoDate(at);
            if (!days.has(date)) continue;
            entries.push({
                key: `log-${log.id ?? `${log.medication_id}-${instant}`}`,
                logId: log.id,
                date,
                time: clock(at),
                name: medNameById.get(log.medication_id) ?? 'Medication',
                dose: log.dose_amount != null
                    ? `${log.dose_amount} ${log.dose_unit ?? ''}`
                    : null,
                status: log.status,
                sortKey: localStamp(at),
            });
        }

        for (const day of historyDays) {
            for (const dose of dueDosesForDate(medications, schedules, logs, day)) {
                if (dose.status !== 'missed') continue;
                entries.push({
                    key: `missed-${dose.schedule.id}-${dose.dueIso}`,
                    date: day,
                    time: clock(dose.dueAt),
                    name: dose.medication.name,
                    dose: dose.medication.dose_amount != null
                        ? `${dose.medication.dose_amount} ${dose.medication.dose_unit ?? ''}`
                        : null,
                    status: 'missed',
                    sortKey: localStamp(dose.dueAt),
                });
            }
        }

        return entries.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
    }, [historyDays, logs, medNameById, medications, schedules]);

    const historyLabel = useMemo(() => {
        const first = new Date(`${historyDays[0]}T00:00:00`);
        const last = new Date(`${historyDays[6]}T00:00:00`);
        const short = (date: Date) => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
        return `${short(first)} – ${short(last)}`;
    }, [historyDays]);

    const refresh = async () => {
        await Promise.all([
            queryClient.invalidateQueries({ queryKey: queryKeys.medications }),
            queryClient.invalidateQueries({ queryKey: queryKeys.medicationSchedules }),
            queryClient.invalidateQueries({ queryKey: queryKeys.medicationLogs }),
            queryClient.invalidateQueries({ queryKey: queryKeys.painEntries }),
        ]);
    };

    const logDose = async (dose: typeof doses[number], status: 'taken' | 'skipped') => {
        setBusy(true);
        try {
            await markDose({
                medicationId: dose.medication.id!,
                scheduleId: dose.schedule.id,
                scheduledFor: dose.dueIso,
                status,
                doseAmount: dose.medication.dose_amount ?? null,
                doseUnit: dose.medication.dose_unit ?? null,
            });
            await refresh();
            notify('success', `${dose.medication.name} marked ${status}.`);
        } catch {
            notify('error', `Could not mark ${dose.medication.name} as ${status}.`);
        } finally {
            setBusy(false);
        }
    };

    const logAdHoc = async () => {
        const medication = medications.find(item => item.id === adHocId);
        if (!medication?.id) return;
        setBusy(true);
        try {
            await markDose({
                medicationId: medication.id,
                status: 'taken',
                doseAmount: medication.dose_amount ?? null,
                doseUnit: medication.dose_unit ?? null,
            });
            setAdHocId('');
            await refresh();
            notify('success', `${medication.name} marked taken now.`);
        } catch {
            notify('error', `Could not mark ${medication.name} as taken.`);
        } finally {
            setBusy(false);
        }
    };

    const removeAdHocLog = async (log: typeof unscheduledToday[number]) => {
        if (!log.id) return;
        setBusy(true);
        try {
            await deleteMedicationLog(log.id);
            await refresh();
            notify('info', 'Taken dose removed.');
        } catch {
            notify('error', 'Could not remove the taken dose.');
        } finally {
            setBusy(false);
        }
    };

    const removeHistoryDose = async (entry: HistoryDose) => {
        if (!entry.logId || busy) return;
        setBusy(true);
        try {
            await deleteMedicationLog(entry.logId);
            await refresh();
            notify('info', 'Dose removed.');
        } catch {
            notify('error', 'Could not remove the dose.');
        } finally {
            setBusy(false);
        }
    };

    const submitMedication = async () => {
        if (!medDraft.name.trim() || busy) return;
        setBusy(true);
        try {
            const saved = await saveMedication({ ...medDraft, name: medDraft.name.trim() });
            if (medScheduleTime && saved.id && medScheduleDays.length > 0) {
                await saveMedicationSchedule({
                    medication_id: saved.id,
                    time_of_day: `${medScheduleTime}:00`,
                    days_of_week: medScheduleDays,
                });
            }
            setMedDraft(blankMedication());
            setMedScheduleTime('');
            setMedScheduleDays([1, 2, 3, 4, 5, 6, 7]);
            await refresh();
            notify('success', medScheduleTime
                ? `${saved.name} saved with a schedule.`
                : `${saved.name} saved.`);
        } catch {
            notify('error', 'Could not save the medication.');
        } finally {
            setBusy(false);
        }
    };

    const removeMedication = (medication: Medication) => {
        if (!medication.id) return;
        showConfirm({
            title: `Delete ${medication.name}?`,
            description: 'Its schedules and logs are removed with it.',
            confirmLabel: 'Delete',
            danger: true,
            onConfirm: async () => {
                await deleteMedication(medication.id!);
                await refresh();
            },
            onCancel: () => undefined,
        });
    };

    const addSchedule = async (medication: Medication) => {
        const time = scheduleTime[medication.id!];
        const days = scheduleDays[medication.id!] ?? [1, 2, 3, 4, 5, 6, 7];
        if (!time || days.length === 0 || !medication.id) return;
        setBusy(true);
        try {
            await saveMedicationSchedule({
                medication_id: medication.id,
                time_of_day: `${time}:00`,
                days_of_week: days,
            });
            setScheduleTime(current => ({ ...current, [medication.id!]: '' }));
            await refresh();
            notify('success', `Schedule added for ${medication.name}.`);
        } catch {
            notify('error', `Could not add a schedule for ${medication.name}.`);
        } finally {
            setBusy(false);
        }
    };

    const removeSchedule = (id: string) => {
        showConfirm({
            title: 'Remove this schedule?',
            description: 'Past logs stay; only future doses stop being due.',
            confirmLabel: 'Remove',
            danger: true,
            onConfirm: async () => {
                await deleteMedicationSchedule(id);
                await refresh();
            },
            onCancel: () => undefined,
        });
    };

    const submitPain = async () => {
        if (busy) return;
        setBusy(true);
        try {
            await savePainEntry({
                pain_date: painDraft.date,
                pain_time: painDraft.time ? `${painDraft.time}:00` : null,
                intensity: painDraft.intensity,
                depth: painDraft.depth || null,
                regions: painDraft.regions,
                types: painDraft.types,
                duration_minutes: painDraft.duration ? Number(painDraft.duration) : null,
                triggers: painDraft.triggers.split(',').map(value => value.trim()).filter(Boolean),
                description: painDraft.description.trim() || null,
            });
            setPainDraft(blankPain());
            await refresh();
        } finally {
            setBusy(false);
        }
    };

    const removePain = (entry: PainEntry) => {
        if (!entry.id) return;
        showConfirm({
            title: 'Delete this pain entry?',
            confirmLabel: 'Delete',
            danger: true,
            onConfirm: async () => {
                await deletePainEntry(entry.id!);
                await refresh();
            },
            onCancel: () => undefined,
        });
    };

    const toggleList = (list: string[], value: string): string[] =>
        list.includes(value) ? list.filter(item => item !== value) : [...list, value];

    const toggleDay = (list: number[], value: number): number[] =>
        list.includes(value) ? list.filter(item => item !== value) : [...list, value].sort((a, b) => a - b);

    return (
        <>
            <Title title="Health" />
            <div className="daily-logs-page-wrapper">
                <div className="dashboard-section daily-logs-section">
                    <div className="daily-logs-card health-card">
                        {/* The breakdown is always open on this page: unlike the Daily
                            Log, there is no control above it to close it again. */}
                        <div className="daily-log-score-col">
                            <ScoreCard
                                score={score}
                                dateLabel={dateLabel}
                                eyebrow="Health"
                                groups={groups}
                                expanded
                            />

                            <div className="card puzzle-card health-history-card">
                                <div className="card-header">
                                    <Tabs
                                        tabs={[
                                            { id: 'meds', label: 'Meds', badge: historyDoses.length },
                                            { id: 'pain', label: 'Pain', badge: historyPain.length },
                                        ]}
                                        active={historyTab}
                                        onChange={id => setHistoryTab(id as 'meds' | 'pain')}
                                        label="Health history"
                                    />
                                    <div className="health-week-nav">
                                        <button
                                            type="button"
                                            className="book-action-btn"
                                            onClick={() => setHistoryWeek(week => week + 1)}
                                            data-tip="Previous week"
                                            aria-label="Previous week"
                                        >
                                            <ChevronLeft size={14} />
                                        </button>
                                        <span className="health-week-label">{historyLabel}</span>
                                        <button
                                            type="button"
                                            className="book-action-btn"
                                            onClick={() => setHistoryWeek(week => Math.max(0, week - 1))}
                                            disabled={historyWeek === 0}
                                            data-tip="Next week"
                                            aria-label="Next week"
                                        >
                                            <ChevronRight size={14} />
                                        </button>
                                    </div>
                                </div>
                                <div className="card-body">
                                    <div className="health-week-grid">
                                        {historyDays.map(day => {
                                            const entries = historyPain.filter(entry => entry.pain_date === day);
                                            const peak = entries.length
                                                ? Math.max(...entries.map(entry => entry.intensity))
                                                : null;
                                            const dayDoses = historyDoses.filter(entry => entry.date === day);
                                            const taken = dayDoses.filter(entry => entry.status === 'taken').length;
                                            const markLabel = historyTab === 'meds'
                                                ? (dayDoses.length ? String(dayDoses.length) : '–')
                                                : (peak != null ? String(peak) : '–');
                                            const markColor = historyTab === 'meds'
                                                ? (dayDoses.length
                                                    ? getScoreColor(Math.round((taken / dayDoses.length) * 100))
                                                    : undefined)
                                                : (peak != null ? getScoreColor(100 - peak * 10) : undefined);
                                            const weekday = new Date(`${day}T00:00:00`)
                                                .toLocaleDateString('en-US', { weekday: 'narrow' });
                                            return (
                                                <div
                                                    key={day}
                                                    className={`health-week-day${day === today ? ' health-week-day--today' : ''}`}
                                                >
                                                    <span className="health-week-day__weekday">{weekday}</span>
                                                    <span className="health-week-day__date">{day.slice(8)}</span>
                                                    <span
                                                        className="health-week-day__mark"
                                                        style={markColor ? { background: markColor } : undefined}
                                                        data-tip={historyTab === 'meds' ? 'Doses' : 'Peak pain /10'}
                                                    >
                                                        {markLabel}
                                                    </span>
                                                </div>
                                            );
                                        })}
                                    </div>

                                    <TabPanel id="meds" hidden={historyTab !== 'meds'}>
                                        {historyDoses.length === 0 ? (
                                            <p className="domain-empty">No medication doses in these seven days.</p>
                                        ) : (
                                            <ul className="health-med-history-list">
                                                {historyDoses.map(entry => (
                                                    <li
                                                        key={entry.key}
                                                        className={`health-med-history-item health-med-history-item--${entry.status}`}
                                                    >
                                                        <div className="health-med-history-head">
                                                            <span className="health-pain-date">
                                                                {entry.date}
                                                                {entry.time ? ` ${entry.time}` : ''}
                                                            </span>
                                                            <span
                                                                className={`domain-chip domain-chip--sm health-history-status--${entry.status}`}
                                                            >
                                                                {STATUS_LABEL[entry.status]}
                                                            </span>
                                                            {entry.logId && (
                                                                <button
                                                                    type="button"
                                                                    className="book-action-btn book-action-btn--danger"
                                                                    disabled={busy}
                                                                    onClick={() => void removeHistoryDose(entry)}
                                                                    data-tip="Delete dose"
                                                                    aria-label={`Delete ${entry.name} dose`}
                                                                >
                                                                    <Trash2 size={13} />
                                                                </button>
                                                            )}
                                                        </div>
                                                        <span className="health-med-history-name">{entry.name}</span>
                                                        {entry.dose && (
                                                            <span className="health-med-history-dose">{entry.dose}</span>
                                                        )}
                                                    </li>
                                                ))}
                                            </ul>
                                        )}
                                    </TabPanel>

                                    <TabPanel id="pain" hidden={historyTab !== 'pain'}>
                                        {historyPain.length === 0 ? (
                                            <p className="domain-empty">No pain logged in these seven days.</p>
                                        ) : (
                                            <ul className="health-pain-list health-pain-list--history">
                                                {historyPain.map(entry => (
                                                    <li key={entry.id} className="health-pain">
                                                        <div className="health-pain-head">
                                                            <span className="health-pain-date">
                                                                {entry.pain_date}
                                                                {entry.pain_time ? ` ${entry.pain_time.slice(0, 5)}` : ''}
                                                            </span>
                                                            <span className="health-pain-intensity">
                                                                {entry.intensity}/10
                                                            </span>
                                                            <button
                                                                type="button"
                                                                className="book-action-btn book-action-btn--danger"
                                                                onClick={() => removePain(entry)}
                                                                aria-label="Delete pain entry"
                                                            >
                                                                <Trash2 size={13} />
                                                            </button>
                                                        </div>
                                                        <div className="domain-chips">
                                                            {entry.regions.map(region => (
                                                                <span key={region} className="domain-chip domain-chip--sm">
                                                                    {regionLabel(region)}
                                                                </span>
                                                            ))}
                                                            {entry.types.map(type => (
                                                                <span key={type} className="domain-chip domain-chip--sm">{type}</span>
                                                            ))}
                                                            {entry.depth && (
                                                                <span className="domain-chip domain-chip--sm">{entry.depth}</span>
                                                            )}
                                                        </div>
                                                        {entry.description && (
                                                            <p className="health-pain-note">{entry.description}</p>
                                                        )}
                                                    </li>
                                                ))}
                                            </ul>
                                        )}
                                    </TabPanel>
                                </div>
                            </div>
                        </div>

                        <div className="daily-log-form domain-form-ui">
                            {/* Middle track: the pain log only. */}
                            <div className="daily-log-main">
                                <div className="daily-log-col" style={{ gridColumn: '1 / -1' }}>
                                    <div className="card puzzle-card">
                                        <div className="card-header">
                                            <h3 className="card-title">Log pain</h3>
                                        </div>
                                        <div className="card-body">
                                            <div className="grid grid-cols-2 gap-4">
                                                <div className="scored-input-wrap">
                                                    <input
                                                        id="pain-date"
                                                        type="date"
                                                        className="scored-input"
                                                        value={painDraft.date}
                                                        onChange={event => setPainDraft({ ...painDraft, date: event.target.value })}
                                                    />
                                                    <label className="scored-input-label" htmlFor="pain-date">Date</label>
                                                </div>
                                                <div className="scored-input-wrap">
                                                    <input
                                                        id="pain-time"
                                                        type="time"
                                                        className="scored-input"
                                                        value={painDraft.time}
                                                        onChange={event => setPainDraft({ ...painDraft, time: event.target.value })}
                                                    />
                                                    <label className="scored-input-label" htmlFor="pain-time">Time</label>
                                                </div>
                                            </div>

                                            <div className="grid grid-cols-2 gap-4">
                                                <div className="scored-input-wrap">
                                                    <input
                                                        className="scored-input"
                                                        type="number"
                                                        min={0}
                                                        max={10}
                                                        value={painDraft.intensity}
                                                        onChange={event => {
                                                            const value = Math.max(0, Math.min(10, Number(event.target.value)));
                                                            setPainDraft({ ...painDraft, intensity: Number.isFinite(value) ? value : 0 });
                                                        }}
                                                        placeholder=" "
                                                    />
                                                    <label className="scored-input-label">
                                                        Intensity<span className="scored-input-goal-inline">/10</span>
                                                    </label>
                                                </div>
                                                <div className="scored-input-wrap">
                                                    <input
                                                        className="scored-input"
                                                        inputMode="numeric"
                                                        value={painDraft.duration}
                                                        onChange={event => setPainDraft({ ...painDraft, duration: event.target.value })}
                                                        placeholder=" "
                                                    />
                                                    <label className="scored-input-label">
                                                        Minutes<span className="scored-input-goal-inline">min</span>
                                                    </label>
                                                </div>
                                            </div>

                                            <div className="scored-input-wrap">
                                                <select
                                                    id="pain-depth"
                                                    className="scored-input"
                                                    value={painDraft.depth}
                                                    onChange={event => setPainDraft({
                                                        ...painDraft,
                                                        depth: event.target.value as PainDepth | '',
                                                    })}
                                                >
                                                    <option value="">Not sure</option>
                                                    {DEPTHS.map(depth => (
                                                        <option key={depth.value} value={depth.value}>{depth.label}</option>
                                                    ))}
                                                </select>
                                                <label className="scored-input-label" htmlFor="pain-depth">Depth</label>
                                            </div>

                                            <div className="domain-picker">
                                                <span className="form-label">Regions</span>
                                                <div className="domain-chips">
                                                    {BODY_REGIONS.map(region => (
                                                        <button
                                                            key={region.id}
                                                            type="button"
                                                            className={`domain-chip${painDraft.regions.includes(region.label) ? ' domain-chip--on' : ''}`}
                                                            onClick={() => setPainDraft({
                                                                ...painDraft,
                                                                regions: toggleList(painDraft.regions, region.label),
                                                            })}
                                                        >
                                                            {region.label}
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>

                                            <div className="domain-picker">
                                                <span className="form-label">Type</span>
                                                <div className="domain-chips">
                                                    {PAIN_TYPES.map(type => (
                                                        <button
                                                            key={type}
                                                            type="button"
                                                            className={`domain-chip${painDraft.types.includes(type) ? ' domain-chip--on' : ''}`}
                                                            onClick={() => setPainDraft({
                                                                ...painDraft,
                                                                types: toggleList(painDraft.types, type),
                                                            })}
                                                        >
                                                            {type}
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>

                                            <div className="scored-input-wrap">
                                                <input
                                                    className="scored-input"
                                                    value={painDraft.triggers}
                                                    onChange={event => setPainDraft({ ...painDraft, triggers: event.target.value })}
                                                    placeholder=" "
                                                />
                                                <label className="scored-input-label">Triggers</label>
                                            </div>

                                            <label className="form-label" htmlFor="pain-note">In your own words</label>
                                            <textarea
                                                id="pain-note"
                                                className="form-control nutrition-paste"
                                                value={painDraft.description}
                                                onChange={event => setPainDraft({ ...painDraft, description: event.target.value })}
                                                placeholder="Where it is, what it feels like, what makes it worse."
                                            />

                                            <div className="domain-actions">
                                                <button
                                                    type="button"
                                                    className="btn-secondary"
                                                    onClick={() => setPainDraft(blankPain())}
                                                >
                                                    Clear
                                                </button>
                                                <button
                                                    type="button"
                                                    className="btn-primary"
                                                    onClick={() => void submitPain()}
                                                    disabled={busy}
                                                >
                                                    Save entry
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* Right track: add, then what is due, then the records. */}
                            <div className="daily-log-habits daily-log-col">
                                <div className="card puzzle-card">
                                    <div className="card-header">
                                        <h3 className="card-title">Add medication</h3>
                                    </div>
                                    <div className="card-body">
                                        <div className="grid grid-cols-2 gap-4">
                                            <div className="scored-input-wrap">
                                                <select
                                                    id="med-kind"
                                                    className="scored-input"
                                                    value={medDraft.kind}
                                                    onChange={event => setMedDraft({
                                                        ...medDraft,
                                                        kind: event.target.value as MedicationKind,
                                                    })}
                                                >
                                                    <option value="medication">Medication</option>
                                                    <option value="supplement">Supplement</option>
                                                </select>
                                                <label className="scored-input-label" htmlFor="med-kind">Kind</label>
                                            </div>
                                            <div className="scored-input-wrap">
                                                <input
                                                    className="scored-input"
                                                    type="number"
                                                    min={0}
                                                    step="any"
                                                    value={medDraft.dose_amount ?? ''}
                                                    onChange={event => setMedDraft({
                                                        ...medDraft,
                                                        dose_amount: event.target.value ? Number(event.target.value) : null,
                                                    })}
                                                    inputMode="decimal"
                                                    placeholder=" "
                                                />
                                                <label className="scored-input-label">Dose</label>
                                            </div>
                                        </div>

                                        <div className="scored-input-wrap">
                                            <input
                                                className="scored-input"
                                                value={medDraft.name}
                                                onChange={event => setMedDraft({ ...medDraft, name: event.target.value })}
                                                placeholder=" "
                                            />
                                            <label className="scored-input-label">Name</label>
                                        </div>

                                        <div className="grid grid-cols-2 gap-4">
                                            <div className="scored-input-wrap">
                                                <input
                                                    className="scored-input"
                                                    value={medDraft.dose_unit ?? ''}
                                                    onChange={event => setMedDraft({ ...medDraft, dose_unit: event.target.value })}
                                                    placeholder=" "
                                                />
                                                <label className="scored-input-label">Unit</label>
                                            </div>
                                            <div className="scored-input-wrap">
                                                <input
                                                    className="scored-input"
                                                    value={medDraft.form ?? ''}
                                                    onChange={event => setMedDraft({ ...medDraft, form: event.target.value })}
                                                    placeholder=" "
                                                />
                                                <label className="scored-input-label">Form</label>
                                            </div>
                                        </div>

                                        <div className="grid grid-cols-2 gap-4">
                                            <div className="scored-input-wrap">
                                                <input
                                                    id="med-start"
                                                    type="date"
                                                    className="scored-input"
                                                    value={medDraft.start_on ?? ''}
                                                    onChange={event => setMedDraft({
                                                        ...medDraft,
                                                        start_on: event.target.value || null,
                                                    })}
                                                />
                                                <label className="scored-input-label" htmlFor="med-start">Start</label>
                                            </div>
                                            <div className="scored-input-wrap">
                                                <input
                                                    id="med-end"
                                                    type="date"
                                                    className="scored-input"
                                                    value={medDraft.end_on ?? ''}
                                                    onChange={event => setMedDraft({
                                                        ...medDraft,
                                                        end_on: event.target.value || null,
                                                    })}
                                                />
                                                <label className="scored-input-label" htmlFor="med-end">End</label>
                                            </div>
                                        </div>

                                        <div className="health-schedule-form">
                                            <div className="scored-input-wrap health-schedule-time-wrap">
                                                <input
                                                    id="med-schedule-time"
                                                    type="time"
                                                    className="scored-input"
                                                    value={medScheduleTime}
                                                    onChange={event => setMedScheduleTime(event.target.value)}
                                                />
                                                <label className="scored-input-label" htmlFor="med-schedule-time">
                                                    Schedule time
                                                </label>
                                            </div>
                                            <div className="health-days">
                                                {WEEKDAYS.map(day => (
                                                    <button
                                                        key={day.value}
                                                        type="button"
                                                        className={`domain-chip domain-chip--sm${medScheduleDays.includes(day.value) ? ' domain-chip--on' : ''}`}
                                                        aria-pressed={medScheduleDays.includes(day.value)}
                                                        onClick={() => setMedScheduleDays(
                                                            current => toggleDay(current, day.value),
                                                        )}
                                                    >
                                                        {day.label}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>

                                        <div className="domain-actions">
                                            <button
                                                type="button"
                                                className="btn-secondary"
                                                onClick={() => {
                                                    setMedDraft(blankMedication());
                                                    setMedScheduleTime('');
                                                    setMedScheduleDays([1, 2, 3, 4, 5, 6, 7]);
                                                }}
                                            >
                                                Clear
                                            </button>
                                            <button
                                                type="button"
                                                className="btn-primary"
                                                onClick={() => void submitMedication()}
                                                disabled={busy || !medDraft.name.trim()}
                                            >
                                                Save
                                            </button>
                                        </div>
                                    </div>
                                </div>

                                <div className="card puzzle-card">
                                    <div className="card-header">
                                        <h3 className="card-title">Due today</h3>
                                        {adherence != null && (
                                            <span className="text-sm opacity-70 ml-2">
                                                {Math.round(adherence * 100)}% over {ADHERENCE_WINDOW_DAYS}d
                                            </span>
                                        )}
                                    </div>
                                    <div className="card-body">
                                        {isLoading ? (
                                            <p className="domain-empty">Loading…</p>
                                        ) : doses.length === 0 ? (
                                            <p className="domain-empty">
                                                No scheduled doses today. Add a time to a medication
                                                and it appears here.
                                            </p>
                                        ) : (
                                            <ul className="health-doses">
                                                {doses.map(dose => (
                                                    <li
                                                        key={`${dose.schedule.id}-${dose.dueIso}`}
                                                        className={`health-dose health-dose--${dose.status}`}
                                                    >
                                                        <div className="health-dose-time">{clock(dose.dueAt)}</div>
                                                        <div className="health-dose-main">
                                                            <span>{dose.medication.name}</span>
                                                            <span>
                                                                {dose.medication.dose_amount != null
                                                                    ? `${dose.medication.dose_amount} ${dose.medication.dose_unit ?? ''}`
                                                                    : dose.medication.kind}
                                                            </span>
                                                        </div>
                                                        <div className="health-dose-actions">
                                                            {dose.status === 'taken' ? (
                                                                <span className="domain-chip domain-chip--on">
                                                                    <Check size={12} /> Taken
                                                                </span>
                                                            ) : dose.status === 'skipped' ? (
                                                                <span className="domain-chip">Skipped</span>
                                                            ) : (
                                                                <>
                                                                    <button
                                                                        type="button"
                                                                        className="domain-chip domain-chip--on"
                                                                        disabled={busy}
                                                                        onClick={() => void logDose(dose, 'taken')}
                                                                    >
                                                                        <Check size={12} /> Taken
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        className="domain-chip"
                                                                        disabled={busy}
                                                                        onClick={() => void logDose(dose, 'skipped')}
                                                                    >
                                                                        <SkipForward size={12} /> Skip
                                                                    </button>
                                                                </>
                                                            )}
                                                        </div>
                                                    </li>
                                                ))}
                                            </ul>
                                        )}

                                        {unscheduledToday.length > 0 && (
                                            <div className="health-taken-now">
                                                <span className="health-taken-now-title">
                                                    Taken without a schedule today
                                                </span>
                                                <ul className="health-doses">
                                                    {unscheduledToday.map(log => (
                                                        <li
                                                            key={log.id ?? `${log.medication_id}-${log.taken_at ?? ''}`}
                                                            className={`health-dose health-dose--${log.status}`}
                                                        >
                                                            <div className="health-dose-time">
                                                                {clock(new Date(
                                                                    log.taken_at
                                                                    ?? log.scheduled_for
                                                                    ?? `${today}T00:00:00`,
                                                                ))}
                                                            </div>
                                                            <div className="health-dose-main">
                                                                <span>
                                                                    {medNameById.get(log.medication_id) ?? 'Medication'}
                                                                </span>
                                                                <span>
                                                                    {log.dose_amount != null
                                                                        ? `${log.dose_amount} ${log.dose_unit ?? ''}`
                                                                        : 'Ad-hoc dose'}
                                                                </span>
                                                            </div>
                                                            <div className="health-dose-actions">
                                                                <span className="domain-chip domain-chip--on">
                                                                    <Check size={12} /> {STATUS_LABEL[log.status]}
                                                                </span>
                                                                {log.id && (
                                                                    <button
                                                                        type="button"
                                                                        className="book-action-btn book-action-btn--danger"
                                                                        disabled={busy}
                                                                        onClick={() => void removeAdHocLog(log)}
                                                                        data-tip="Remove taken dose"
                                                                        aria-label="Remove taken dose"
                                                                    >
                                                                        <X size={12} />
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </li>
                                                    ))}
                                                </ul>
                                            </div>
                                        )}
                                    </div>
                                </div>

                                <div className="card puzzle-card">
                                    <div className="card-header">
                                        <h3 className="card-title">Medications &amp; supplements</h3>
                                        <span className="text-sm opacity-70 ml-2">{medications.length}</span>
                                    </div>
                                    <div className="card-body">
                                        {medications.length === 0 ? (
                                            <p className="domain-empty">
                                                Nothing here yet. Add a medication or supplement above.
                                            </p>
                                        ) : (
                                            <ul className="health-med-list">
                                                {medications.map(medication => {
                                                    const medSchedules = schedules.filter(
                                                        schedule => schedule.medication_id === medication.id,
                                                    );
                                                    const days = scheduleDays[medication.id!] ?? [1, 2, 3, 4, 5, 6, 7];
                                                    return (
                                                        <li key={medication.id} className="health-med">
                                                            <div className="health-med-head">
                                                                <span className="health-med-name">{medication.name}</span>
                                                                <span className="domain-chip domain-chip--sm">
                                                                    {medication.kind}
                                                                </span>
                                                                <span className="health-med-dose">
                                                                    {medication.dose_amount != null
                                                                        ? `${medication.dose_amount} ${medication.dose_unit ?? ''}`
                                                                        : 'No dose set'}
                                                                    {medication.is_active ? '' : ' · inactive'}
                                                                </span>
                                                                <button
                                                                    type="button"
                                                                    className="book-action-btn book-action-btn--danger"
                                                                    onClick={() => removeMedication(medication)}
                                                                    aria-label={`Delete ${medication.name}`}
                                                                >
                                                                    <Trash2 size={13} />
                                                                </button>
                                                            </div>

                                                            <ul className="health-schedules">
                                                                {medSchedules.length === 0 && (
                                                                    <li className="domain-empty">No schedule yet.</li>
                                                                )}
                                                                {medSchedules.map(schedule => (
                                                                    <li key={schedule.id} className="health-schedule">
                                                                        <span className="health-schedule-time">
                                                                            {schedule.time_of_day.slice(0, 5)}
                                                                        </span>
                                                                        <span className="health-schedule-days">
                                                                            {schedule.days_of_week.length === 7
                                                                                ? 'Every day'
                                                                                : schedule.days_of_week
                                                                                    .map(day => WEEKDAYS.find(item => item.value === day)?.label)
                                                                                    .join(' ')}
                                                                        </span>
                                                                        <button
                                                                            type="button"
                                                                            className="book-action-btn book-action-btn--danger"
                                                                            onClick={() => removeSchedule(schedule.id!)}
                                                                            aria-label="Remove schedule"
                                                                        >
                                                                            <X size={13} />
                                                                        </button>
                                                                    </li>
                                                                ))}
                                                            </ul>

                                                            <div className="health-schedule-form">
                                                                <div className="scored-input-wrap health-schedule-time-wrap">
                                                                    <input
                                                                        type="time"
                                                                        className="scored-input"
                                                                        value={scheduleTime[medication.id!] ?? ''}
                                                                        onChange={event => setScheduleTime(current => ({
                                                                            ...current,
                                                                            [medication.id!]: event.target.value,
                                                                        }))}
                                                                    />
                                                                    <label className="scored-input-label">Dose time</label>
                                                                </div>
                                                                <div className="health-days">
                                                                    {WEEKDAYS.map(day => (
                                                                        <button
                                                                            key={day.value}
                                                                            type="button"
                                                                            className={`domain-chip domain-chip--sm${days.includes(day.value) ? ' domain-chip--on' : ''}`}
                                                                            aria-pressed={days.includes(day.value)}
                                                                            onClick={() => setScheduleDays(current => ({
                                                                                ...current,
                                                                                [medication.id!]: toggleDay(days, day.value),
                                                                            }))}
                                                                        >
                                                                            {day.label}
                                                                        </button>
                                                                    ))}
                                                                </div>
                                                                <button
                                                                    type="button"
                                                                    className="btn-secondary"
                                                                    onClick={() => void addSchedule(medication)}
                                                                    disabled={busy || !scheduleTime[medication.id!]}
                                                                >
                                                                    Add time
                                                                </button>
                                                            </div>
                                                        </li>
                                                    );
                                                })}
                                            </ul>
                                        )}
                                    </div>
                                </div>

                                <div className="card puzzle-card">
                                    <div className="card-header">
                                        <h3 className="card-title">Ad-hoc dose</h3>
                                    </div>
                                    <div className="card-body">
                                        {medications.length === 0 ? (
                                            <p className="domain-empty">
                                                Add a medication or supplement first.
                                            </p>
                                        ) : (
                                            <div className="domain-inline-form">
                                                <div className="scored-input-wrap domain-inline-field">
                                                    <select
                                                        className="scored-input"
                                                        value={adHocId}
                                                        onChange={event => setAdHocId(event.target.value)}
                                                    >
                                                        <option value="">Choose…</option>
                                                        {medications.filter(med => med.is_active).map(med => (
                                                            <option key={med.id} value={med.id}>{med.name}</option>
                                                        ))}
                                                    </select>
                                                    <label className="scored-input-label">Medication</label>
                                                </div>
                                                <button
                                                    type="button"
                                                    className="btn-primary"
                                                    onClick={() => void logAdHoc()}
                                                    disabled={!adHocId || busy}
                                                >
                                                    Mark taken now
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </>
    );
};

export default HealthPage;