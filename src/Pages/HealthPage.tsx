import React, { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
    Check, ChevronLeft, ChevronRight, Pencil, SkipForward, Trash2, X,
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
    Medication, MedicationKind, MedicationSchedule, PainDepth, PainEntry, PainRegionIntensity,
} from '../services/healthService';
import { PAIN_TYPES } from '../services/healthService';
import {
    adherenceRate, ADHERENCE_WINDOW_DAYS, dueDosesForDate, isoDate, unscheduledLogsForDate,
} from '../utils/health';
import type { DoseStatus } from '../utils/health';
import { healthScoreFor } from '../utils/healthScore';
import { BODY_REGION_GROUPS, BODY_REGIONS, regionLabel } from '../utils/bodyMap';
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

type PainRegionDraft = { label: string; intensity: number };
type PainDraft = {
    date: string;
    time: string;
    intensity: number;
    depth: PainDepth | '';
    regions: PainRegionDraft[];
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

const blankAdHoc = () => ({
    medicationId: '',
    doseAmount: '' as string | number,
    doseUnit: '',
    date: todayString(),
    time: new Date().toTimeString().slice(0, 5),
    status: 'taken' as 'taken' | 'skipped',
    note: '',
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

    const [adHoc, setAdHoc] = useState(blankAdHoc());
    const [medSearch, setMedSearch] = useState('');
    const [scheduleMedId, setScheduleMedId] = useState('');
    const [editingMedId, setEditingMedId] = useState<string | null>(null);
    const [editingScheduleId, setEditingScheduleId] = useState<string | null>(null);
    const [scheduleStart, setScheduleStart] = useState('');
    const [scheduleEnd, setScheduleEnd] = useState('');
    const [regionSearch, setRegionSearch] = useState('');
    const [painDraft, setPainDraft] = useState<PainDraft>(blankPain());
    const [editingPainId, setEditingPainId] = useState<string | null>(null);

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

    const filteredMeds = useMemo(() => {
        const q = medSearch.trim().toLowerCase();
        if (!q) return medications;
        return medications.filter(medication =>
            medication.name.toLowerCase().includes(q)
            || medication.kind.toLowerCase().includes(q)
            || (medication.form ?? '').toLowerCase().includes(q));
    }, [medications, medSearch]);

    const scheduleMed = useMemo(
        () => medications.find(med => med.id === (scheduleMedId || filteredMeds[0]?.id)) ?? filteredMeds[0] ?? null,
        [medications, scheduleMedId, filteredMeds],
    );

    const filteredRegionGroups = useMemo(() => {
        const q = regionSearch.trim().toLowerCase();
        return BODY_REGION_GROUPS.map(group => ({
            group,
            regions: BODY_REGIONS.filter(region =>
                region.group === group
                && (!q || region.label.toLowerCase().includes(q) || region.id.includes(q.replace(/\s+/g, '_')))),
        })).filter(entry => entry.regions.length > 0);
    }, [regionSearch]);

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
        const medication = medications.find(item => item.id === adHoc.medicationId);
        if (!medication?.id || busy) return;
        const amount = adHoc.doseAmount === '' ? (medication.dose_amount ?? null) : Number(adHoc.doseAmount);
        const takenAt = adHoc.date
            ? new Date(`${adHoc.date}T${adHoc.time || '00:00'}:00`).toISOString()
            : new Date().toISOString();
        setBusy(true);
        try {
            await markDose({
                medicationId: medication.id,
                takenAt,
                status: adHoc.status,
                doseAmount: Number.isFinite(amount as number) ? (amount as number) : null,
                doseUnit: (adHoc.doseUnit || medication.dose_unit || null) as string | null,
                note: adHoc.note.trim() || null,
            });
            setAdHoc(blankAdHoc());
            await refresh();
            notify('success', `${medication.name} logged.`);
        } catch {
            notify('error', `Could not log ${medication.name}.`);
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
        if (medDraft.start_on && medDraft.end_on && medDraft.end_on < medDraft.start_on) {
            notify('error', 'End date cannot be before start date.');
            return;
        }
        setBusy(true);
        try {
            const saved = await saveMedication({
                ...medDraft,
                id: editingMedId ?? medDraft.id,
                name: medDraft.name.trim(),
            });
            if (!editingMedId && medScheduleTime && saved.id && medScheduleDays.length > 0) {
                await saveMedicationSchedule({
                    medication_id: saved.id,
                    time_of_day: `${medScheduleTime}:00`,
                    days_of_week: medScheduleDays,
                });
            }
            setMedDraft(blankMedication());
            setEditingMedId(null);
            setMedScheduleTime('');
            setMedScheduleDays([1, 2, 3, 4, 5, 6, 7]);
            await refresh();
            notify('success', !editingMedId && medScheduleTime
                ? `${saved.name} saved with a schedule.`
                : `${saved.name} saved.`);
        } catch {
            notify('error', 'Could not save the medication.');
        } finally {
            setBusy(false);
        }
    };

    const startEditMedication = (medication: Medication) => {
        setEditingMedId(medication.id ?? null);
        setMedDraft({ ...medication });
        setMedScheduleTime('');
        setMedScheduleDays([1, 2, 3, 4, 5, 6, 7]);
        window.scrollTo?.({ top: 0, behavior: 'smooth' });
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
        if (scheduleStart && scheduleEnd && scheduleEnd < scheduleStart) {
            notify('error', 'Schedule end date cannot be before start date.');
            return;
        }
        setBusy(true);
        try {
            await saveMedicationSchedule({
                ...(editingScheduleId ? { id: editingScheduleId } : {}),
                medication_id: medication.id,
                time_of_day: `${time}:00`,
                days_of_week: days,
                starts_on: scheduleStart || null,
                ends_on: scheduleEnd || null,
            });
            setScheduleTime(current => ({ ...current, [medication.id!]: '' }));
            setEditingScheduleId(null);
            setScheduleStart('');
            setScheduleEnd('');
            await refresh();
            notify('success', editingScheduleId
                ? `Schedule updated for ${medication.name}.`
                : `Schedule added for ${medication.name}.`);
        } catch {
            notify('error', editingScheduleId
                ? `Could not update the schedule for ${medication.name}.`
                : `Could not add a schedule for ${medication.name}.`);
        } finally {
            setBusy(false);
        }
    };

    const startEditSchedule = (schedule: MedicationSchedule) => {
        if (!schedule.medication_id) return;
        setScheduleMedId(schedule.medication_id);
        setScheduleTime(current => ({ ...current, [schedule.medication_id]: schedule.time_of_day.slice(0, 5) }));
        setScheduleDays(current => ({ ...current, [schedule.medication_id]: schedule.days_of_week }));
        setScheduleStart(schedule.starts_on ?? '');
        setScheduleEnd(schedule.ends_on ?? '');
        setEditingScheduleId(schedule.id ?? null);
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
        if (!painDraft.date) {
            notify('error', 'Choose a date for the pain entry.');
            return;
        }
        if (painDraft.duration && (!Number.isFinite(Number(painDraft.duration)) || Number(painDraft.duration) < 0)) {
            notify('error', 'Duration cannot be negative.');
            return;
        }
        const regionIntensities = painDraft.regions;
        const overallIntensity = regionIntensities.length
            ? Math.max(painDraft.intensity, ...regionIntensities.map(region => region.intensity))
            : painDraft.intensity;
        setBusy(true);
        try {
            await savePainEntry({
                ...(editingPainId ? { id: editingPainId } : {}),
                pain_date: painDraft.date,
                pain_time: painDraft.time ? `${painDraft.time}:00` : null,
                intensity: overallIntensity,
                depth: painDraft.depth || null,
                regions: regionIntensities.map(region => region.label),
                region_intensities: regionIntensities,
                types: painDraft.types,
                duration_minutes: painDraft.duration ? Number(painDraft.duration) : null,
                triggers: painDraft.triggers.split(',').map(value => value.trim()).filter(Boolean),
                description: painDraft.description.trim() || null,
                body_map: regionIntensities.length
                    ? { version: 1, regions: regionIntensities }
                    : null,
            });
            setPainDraft(blankPain());
            setEditingPainId(null);
            await refresh();
        } finally {
            setBusy(false);
        }
    };

    const startEditPain = (entry: PainEntry) => {
        const regionIntensities: PainRegionIntensity[] = Array.isArray(entry.region_intensities) && entry.region_intensities.length
            ? entry.region_intensities
            : Array.isArray((entry.body_map as any)?.regions)
                ? ((entry.body_map as any).regions as PainRegionIntensity[])
                : entry.regions.map(label => ({ label, intensity: entry.intensity }));
        setEditingPainId(entry.id ?? null);
        setPainDraft({
            date: entry.pain_date,
            time: entry.pain_time ? entry.pain_time.slice(0, 5) : '',
            intensity: entry.intensity,
            depth: entry.depth ?? '',
            regions: regionIntensities,
            types: [...entry.types],
            duration: entry.duration_minutes != null ? String(entry.duration_minutes) : '',
            triggers: entry.triggers.join(', '),
            description: entry.description ?? '',
        });
        window.scrollTo?.({ top: 0, behavior: 'smooth' });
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
                                                                className="book-action-btn"
                                                                onClick={() => startEditPain(entry)}
                                                                data-tip="Edit pain entry"
                                                                aria-label="Edit pain entry"
                                                            >
                                                                <Pencil size={13} />
                                                            </button>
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
                                                        {(() => {
                                                            const fromColumn = Array.isArray(entry.region_intensities) && entry.region_intensities.length
                                                                ? entry.region_intensities
                                                                : Array.isArray((entry.body_map as any)?.regions)
                                                                    ? ((entry.body_map as any).regions as PainRegionIntensity[])
                                                                    : [];
                                                            return fromColumn.length ? (
                                                                <div className="health-region-intensity-history">
                                                                    {fromColumn.map((r: PainRegionIntensity) => (
                                                                        <span key={r.label} className="domain-chip domain-chip--sm">{r.label}: {r.intensity}/10</span>
                                                                    ))}
                                                                </div>
                                                            ) : null;
                                                        })()}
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
                                            <h3 className="card-title">{editingPainId ? 'Edit pain entry' : 'Log pain'}</h3>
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
                                                        Overall intensity<span className="scored-input-goal-inline">/10</span>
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
                                                <span className="form-label">Regions (select & set intensity)</span>
                                                <div className="scored-input-wrap" style={{ marginBottom: '0.5rem' }}>
                                                    <input
                                                        className="scored-input"
                                                        value={regionSearch}
                                                        onChange={event => setRegionSearch(event.target.value)}
                                                        placeholder=" "
                                                    />
                                                    <label className="scored-input-label">Search regions (e.g. jaw)</label>
                                                </div>
                                                <div className="health-region-groups">
                                                    {filteredRegionGroups.map(({ group, regions }) => (
                                                        <div key={group} className="health-region-group">
                                                            <span className="health-region-group__title">{group}</span>
                                                            <div className="domain-chips">
                                                                {regions.map(region => {
                                                                    const selected = painDraft.regions.some(item => item.label === region.label);
                                                                    return (
                                                                        <button
                                                                            key={region.id}
                                                                            type="button"
                                                                            className={`domain-chip${selected ? ' domain-chip--on' : ''}`}
                                                                            onClick={() => setPainDraft(current => {
                                                                                const exists = current.regions.some(item => item.label === region.label);
                                                                                return {
                                                                                    ...current,
                                                                                    regions: exists
                                                                                        ? current.regions.filter(item => item.label !== region.label)
                                                                                        : [...current.regions, { label: region.label, intensity: current.intensity }],
                                                                                };
                                                                            })}
                                                                        >
                                                                            {region.label}
                                                                        </button>
                                                                    );
                                                                })}
                                                            </div>
                                                        </div>
                                                    ))}
                                                </div>
                                                {painDraft.regions.length > 0 && (
                                                    <div className="health-region-intensities">
                                                        <span className="form-label">Intensity per region</span>
                                                        {painDraft.regions.map(region => (
                                                            <div key={region.label} className="health-region-intensity-row">
                                                                <span className="health-region-intensity-name">{region.label}</span>
                                                                <input
                                                                    type="range"
                                                                    min={0}
                                                                    max={10}
                                                                    value={region.intensity}
                                                                    onChange={event => {
                                                                        const value = Number(event.target.value);
                                                                        setPainDraft(current => ({
                                                                            ...current,
                                                                            regions: current.regions.map(item =>
                                                                                item.label === region.label ? { ...item, intensity: value } : item),
                                                                        }));
                                                                    }}
                                                                    aria-label={`${region.label} intensity`}
                                                                />
                                                                <span className="health-region-intensity-value">{region.intensity}/10</span>
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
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
                                                    onClick={() => {
                                                        setPainDraft(blankPain());
                                                        setEditingPainId(null);
                                                    }}
                                                >
                                                    {editingPainId ? 'Cancel edit' : 'Clear'}
                                                </button>
                                                <button
                                                    type="button"
                                                    className="btn-primary"
                                                    onClick={() => void submitPain()}
                                                    disabled={busy}
                                                >
                                                    {editingPainId ? 'Update entry' : 'Save entry'}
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
                                        <h3 className="card-title">Log dose (no schedule)</h3>
                                    </div>
                                    <div className="card-body">
                                        {medications.length === 0 ? (
                                            <p className="domain-empty">
                                                Add a medication or supplement first.
                                            </p>
                                        ) : (
                                            <div className="health-adhoc-form">
                                                <div className="scored-input-wrap">
                                                    <select
                                                        className="scored-input"
                                                        value={adHoc.medicationId}
                                                        onChange={event => {
                                                            const id = event.target.value;
                                                            const med = medications.find(item => item.id === id);
                                                            setAdHoc(current => ({
                                                                ...current,
                                                                medicationId: id,
                                                                doseAmount: med?.dose_amount ?? '',
                                                                doseUnit: med?.dose_unit ?? '',
                                                            }));
                                                        }}
                                                    >
                                                        <option value="">Choose medication</option>
                                                        {medications.filter(med => med.is_active).map(med => (
                                                            <option key={med.id} value={med.id}>{med.name}</option>
                                                        ))}
                                                    </select>
                                                    <label className="scored-input-label">Medication</label>
                                                </div>
                                                <div className="grid grid-cols-2 gap-4">
                                                    <div className="scored-input-wrap">
                                                        <input
                                                            className="scored-input"
                                                            type="number"
                                                            min={0}
                                                            step="any"
                                                            value={adHoc.doseAmount}
                                                            onChange={event => setAdHoc(current => ({ ...current, doseAmount: event.target.value === '' ? '' : Number(event.target.value) }))}
                                                            placeholder=" "
                                                        />
                                                        <label className="scored-input-label">Amount</label>
                                                    </div>
                                                    <div className="scored-input-wrap">
                                                        <input
                                                            className="scored-input"
                                                            value={adHoc.doseUnit}
                                                            onChange={event => setAdHoc(current => ({ ...current, doseUnit: event.target.value }))}
                                                            placeholder=" "
                                                        />
                                                        <label className="scored-input-label">Unit</label>
                                                    </div>
                                                </div>
                                                <div className="grid grid-cols-2 gap-4">
                                                    <div className="scored-input-wrap">
                                                        <input
                                                            type="date"
                                                            className="scored-input"
                                                            value={adHoc.date}
                                                            onChange={event => setAdHoc(current => ({ ...current, date: event.target.value }))}
                                                        />
                                                        <label className="scored-input-label">Date</label>
                                                    </div>
                                                    <div className="scored-input-wrap">
                                                        <input
                                                            type="time"
                                                            className="scored-input"
                                                            value={adHoc.time}
                                                            onChange={event => setAdHoc(current => ({ ...current, time: event.target.value }))}
                                                        />
                                                        <label className="scored-input-label">Time</label>
                                                    </div>
                                                </div>
                                                <div className="scored-input-wrap">
                                                    <select
                                                        className="scored-input"
                                                        value={adHoc.status}
                                                        onChange={event => setAdHoc(current => ({ ...current, status: event.target.value as 'taken' | 'skipped' }))}
                                                    >
                                                        <option value="taken">Taken</option>
                                                        <option value="skipped">Skipped</option>
                                                    </select>
                                                    <label className="scored-input-label">Status</label>
                                                </div>
                                                <div className="scored-input-wrap">
                                                    <input
                                                        className="scored-input"
                                                        value={adHoc.note}
                                                        onChange={event => setAdHoc(current => ({ ...current, note: event.target.value }))}
                                                        placeholder=" "
                                                    />
                                                    <label className="scored-input-label">Note (optional)</label>
                                                </div>
                                                <div className="domain-actions">
                                                    <button type="button" className="btn-secondary" onClick={() => setAdHoc(blankAdHoc())}>Clear</button>
                                                    <button
                                                        type="button"
                                                        className="btn-primary"
                                                        onClick={() => void logAdHoc()}
                                                        disabled={!adHoc.medicationId || busy}
                                                    >
                                                        Log dose
                                                    </button>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                </div>
                                <div className="card puzzle-card">
                                    <div className="card-header">
                                        <h3 className="card-title">{editingMedId ? 'Edit medication' : 'Add medication'}</h3>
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

                                        <div className="scored-input-wrap">
                                            <input
                                                className="scored-input"
                                                value={medDraft.notes ?? ''}
                                                onChange={event => setMedDraft({ ...medDraft, notes: event.target.value })}
                                                placeholder=" "
                                            />
                                            <label className="scored-input-label">Notes (optional)</label>
                                        </div>

                                        <label className="health-active-toggle">
                                            <input
                                                type="checkbox"
                                                checked={medDraft.is_active}
                                                onChange={event => setMedDraft({ ...medDraft, is_active: event.target.checked })}
                                            />
                                            Active medication
                                        </label>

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
                                                    setEditingMedId(null);
                                                    setMedScheduleTime('');
                                                    setMedScheduleDays([1, 2, 3, 4, 5, 6, 7]);
                                                }}
                                            >
                                                {editingMedId ? 'Cancel edit' : 'Clear'}
                                            </button>
                                            <button
                                                type="button"
                                                className="btn-primary"
                                                onClick={() => void submitMedication()}
                                                disabled={busy || !medDraft.name.trim()}
                                            >
                                                {editingMedId ? 'Update' : 'Save'}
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
                                        <h3 className="card-title">Schedule</h3>
                                    </div>
                                    <div className="card-body">
                                        <div className="scored-input-wrap">
                                            <input
                                                className="scored-input"
                                                value={medSearch}
                                                onChange={event => setMedSearch(event.target.value)}
                                                placeholder=" "
                                            />
                                            <label className="scored-input-label">Search saved meds/supplements</label>
                                        </div>
                                        {filteredMeds.length === 0 ? (
                                            <p className="domain-empty">No medications match your search.</p>
                                        ) : (
                                            <>
                                                <div className="scored-input-wrap">
                                                    <select
                                                        className="scored-input"
                                                        value={scheduleMed?.id ?? ''}
                                                        onChange={event => setScheduleMedId(event.target.value)}
                                                    >
                                                        {filteredMeds.map(med => (
                                                            <option key={med.id} value={med.id}>{med.name} ({med.kind})</option>
                                                        ))}
                                                    </select>
                                                    <label className="scored-input-label">Medication</label>
                                                </div>
                                                {scheduleMed?.id && (
                                                    <div className="health-schedule-form">
                                                        <div className="scored-input-wrap health-schedule-time-wrap">
                                                            <input
                                                                type="time"
                                                                className="scored-input"
                                                                value={scheduleTime[scheduleMed.id] ?? ''}
                                                                onChange={event => setScheduleTime(current => ({ ...current, [scheduleMed.id!]: event.target.value }))}
                                                            />
                                                            <label className="scored-input-label">Dose time</label>
                                                        </div>
                                                        <div className="health-days">
                                                            {WEEKDAYS.map(day => {
                                                                const days = scheduleDays[scheduleMed.id!] ?? [1, 2, 3, 4, 5, 6, 7];
                                                                return (
                                                                    <button
                                                                        key={day.value}
                                                                        type="button"
                                                                        className={`domain-chip domain-chip--sm${days.includes(day.value) ? ' domain-chip--on' : ''}`}
                                                                        aria-pressed={days.includes(day.value)}
                                                                        onClick={() => setScheduleDays(current => ({
                                                                            ...current,
                                                                            [scheduleMed.id!]: toggleDay(days, day.value),
                                                                        }))}
                                                                    >
                                                                        {day.label}
                                                                    </button>
                                                                );
                                                            })}
                                                        </div>
                                                        <div className="grid grid-cols-2 gap-4" style={{ width: '100%' }}>
                                                            <div className="scored-input-wrap">
                                                                <input
                                                                    type="date"
                                                                    className="scored-input"
                                                                    value={scheduleStart}
                                                                    onChange={event => setScheduleStart(event.target.value)}
                                                                />
                                                                <label className="scored-input-label">Start date</label>
                                                            </div>
                                                            <div className="scored-input-wrap">
                                                                <input
                                                                    type="date"
                                                                    className="scored-input"
                                                                    value={scheduleEnd}
                                                                    onChange={event => setScheduleEnd(event.target.value)}
                                                                />
                                                                <label className="scored-input-label">End date</label>
                                                            </div>
                                                        </div>
                                                        {editingScheduleId && (
                                                            <button
                                                                type="button"
                                                                className="btn-secondary"
                                                                onClick={() => {
                                                                    setEditingScheduleId(null);
                                                                    setScheduleTime(current => ({ ...current, [scheduleMed.id!]: '' }));
                                                                    setScheduleStart('');
                                                                    setScheduleEnd('');
                                                                }}
                                                            >
                                                                Cancel edit
                                                            </button>
                                                        )}
                                                        <button
                                                            type="button"
                                                            className="btn-primary"
                                                            onClick={() => void addSchedule(scheduleMed)}
                                                            disabled={busy || !scheduleTime[scheduleMed.id!]}
                                                        >
                                                            {editingScheduleId ? 'Save schedule' : 'Add schedule'}
                                                        </button>
                                                    </div>
                                                )}
                                                {scheduleMed?.id && (
                                                    <ul className="health-schedules" style={{ marginTop: '0.6rem' }}>
                                                        {schedules.filter(s => s.medication_id === scheduleMed.id).length === 0 && (
                                                            <li className="domain-empty">No schedule yet for {scheduleMed.name}.</li>
                                                        )}
                                                        {schedules.filter(s => s.medication_id === scheduleMed.id).map(schedule => (
                                                            <li key={schedule.id} className="health-schedule">
                                                                <span className="health-schedule-time">{schedule.time_of_day.slice(0, 5)}</span>
                                                                <span className="health-schedule-days">
                                                                    {schedule.days_of_week.length === 7 ? 'Every day' : schedule.days_of_week.map(day => WEEKDAYS.find(item => item.value === day)?.label).join(' ')}
                                                                    {schedule.starts_on ? ` from ${schedule.starts_on}` : ''}
                                                                    {schedule.ends_on ? ` until ${schedule.ends_on}` : ''}
                                                                </span>
                                                                <button type="button" className="book-action-btn" onClick={() => startEditSchedule(schedule)} data-tip="Edit schedule" aria-label="Edit schedule">
                                                                    <Pencil size={13} />
                                                                </button>
                                                                <button type="button" className="book-action-btn book-action-btn--danger" onClick={() => removeSchedule(schedule.id!)} aria-label="Remove schedule">
                                                                    <X size={13} />
                                                                </button>
                                                            </li>
                                                        ))}
                                                    </ul>
                                                )}
                                            </>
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
                                                                    className="book-action-btn"
                                                                    onClick={() => startEditMedication(medication)}
                                                                    data-tip={`Edit ${medication.name}`}
                                                                    aria-label={`Edit ${medication.name}`}
                                                                >
                                                                    <Pencil size={13} />
                                                                </button>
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

                                
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </>
    );
};

export default HealthPage;
