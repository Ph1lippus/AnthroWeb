import React, { useCallback, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import {
    Calendar, CalendarCheck2, ChevronLeft, ChevronRight, ClipboardPaste,
    Plus, Rows3, Star, Trash2, X,
} from 'lucide-react';
import Title from '../Components/Title';
import ScoreCard from '../Components/DailyLog/ScoreCard';
import type { BreakdownGroup } from '../Components/DailyLog/BreakdownPanel';
import { addDays, formatDayLabel, isDateString, todayString } from '../utils/dates';
import { useNutrition } from '../hooks/useNutrition';
import { useUserSettings } from '../hooks/useUserSettings';
import {
    deleteFood, deleteFoodEntry, saveFood, saveFoodEntries, saveFoodEntry,
    syncDailyLogFromFood,
} from '../services/nutritionService';
import type { Food, FoodEntry, FoodMeal, NutritionTotals } from '../services/nutritionService';
import { parseFoodPaste, parseDayTotals, toFoodEntry } from '../utils/nutritionParse';
import type { ParsedFoodRow } from '../utils/nutritionParse';
import {
    NUTRITION_MACRO_KEYS, NUTRITION_QUALITY_KEYS, nutritionMetricsFor, nutritionScoreFor,
} from '../utils/nutritionScore';
import type { NutritionMetric } from '../utils/nutritionScore';
import { getScoreColor } from '../utils/dailyScoring';
import type { ActiveGoals } from '../utils/dailyScoring';
import { latestGoals, parseGoalHistory } from '../utils/goalHistory';
import { queryKeys } from '../utils/queryKeys';
import { useBootHold } from '../services/bootScreen';
import { useConfirmModal } from '../hooks/useConfirmModal';

const MEALS: Array<{ id: FoodMeal; label: string }> = [
    { id: 'breakfast', label: 'Breakfast' },
    { id: 'lunch', label: 'Lunch' },
    { id: 'dinner', label: 'Dinner' },
    { id: 'snack', label: 'Snacks' },
];

const NUTRIENT_FIELDS: Array<{ key: keyof EntryDraft; label: string; hint: string }> = [
    { key: 'calories', label: 'Calories', hint: 'kcal' },
    { key: 'protein', label: 'Protein', hint: 'g' },
    { key: 'carbs', label: 'Carbs', hint: 'g' },
    { key: 'fat', label: 'Fat', hint: 'g' },
    { key: 'fiber', label: 'Fibre', hint: 'g' },
    { key: 'sugar', label: 'Sugar', hint: 'g' },
    { key: 'sodium', label: 'Sodium', hint: 'mg' },
];

const num = (value: string): number | null => {
    if (!value.trim()) return null;
    const parsed = Number(value.replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : null;
};

const str = (value: number | null | undefined): string =>
    value == null ? '' : String(value);

const fmt = (value: number, digits = 0): string =>
    value.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: 0 });

type EntryDraft = {
    meal: FoodMeal;
    name: string;
    quantity: string;
    unit: string;
    calories: string;
    protein: string;
    carbs: string;
    fat: string;
    fiber: string;
    sugar: string;
    sodium: string;
};

const emptyDraft = (meal: FoodMeal = 'breakfast'): EntryDraft => ({
    meal, name: '', quantity: '1', unit: '',
    calories: '', protein: '', carbs: '', fat: '', fiber: '', sugar: '', sodium: '',
});

const draftFromEntry = (entry: FoodEntry): EntryDraft => ({
    meal: entry.meal,
    name: entry.name,
    quantity: String(entry.quantity ?? 1),
    unit: entry.unit ?? '',
    calories: str(entry.calories),
    protein: str(entry.protein),
    carbs: str(entry.carbs),
    fat: str(entry.fat),
    fiber: str(entry.fiber),
    sugar: str(entry.sugar),
    sodium: str(entry.sodium),
});

const draftFromRow = (row: ParsedFoodRow): EntryDraft => ({
    meal: row.meal,
    name: row.name,
    quantity: row.quantity != null ? String(row.quantity) : '1',
    unit: row.unit ?? '',
    calories: str(row.calories),
    protein: str(row.protein),
    carbs: str(row.carbs),
    fat: str(row.fat),
    fiber: str(row.fiber),
    sugar: str(row.sugar),
    sodium: str(row.sodium),
});

const MacroBar: React.FC<{ totals: NutritionTotals }> = ({ totals }) => {
    const proteinKcal = totals.protein * 4;
    const carbsKcal = totals.carbs * 4;
    const fatKcal = totals.fat * 9;
    const total = proteinKcal + carbsKcal + fatKcal;
    const pct = (value: number) => (total > 0 ? (value / total) * 100 : 0);
    return (
        <div className="nutrition-macrobar" aria-hidden="true">
            <span className="nutrition-macrobar-p" style={{ width: `${pct(proteinKcal)}%` }} />
            <span className="nutrition-macrobar-c" style={{ width: `${pct(carbsKcal)}%` }} />
            <span className="nutrition-macrobar-f" style={{ width: `${pct(fatKcal)}%` }} />
        </div>
    );
};

const chipFor = (metric: NutritionMetric) => {
    if (metric.value == null || !metric.score.logged) {
        return { key: metric.key, label: metric.label, value: '-', tone: 'missing' as const };
    }
    const color = getScoreColor(metric.score.score);
    return {
        key: metric.key,
        label: `${metric.label} ${fmt(metric.value, metric.digits)}${metric.unit === 'kcal' ? ' kcal' : ` ${metric.unit}`}`,
        value: String(metric.score.score),
        tone: 'value' as const,
        color,
    };
};

const loggedCount = (metrics: NutritionMetric[]): number =>
    metrics.filter(metric => metric.score.logged).length;

const NutritionPage: React.FC = () => {
    const today = todayString();
    const [searchParams] = useSearchParams();
    const [date, setDate] = useState(() => {
        const param = searchParams.get('date');
        return param && isDateString(param) ? param : today;
    });
    const queryClient = useQueryClient();
    const { showConfirm } = useConfirmModal();
    const { settings } = useUserSettings();
    const { foods, entries, totals, byMeal, isLoading } = useNutrition(date);

    const [draft, setDraft] = useState<EntryDraft>(emptyDraft());
    const [editingId, setEditingId] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [breakdownOpen, setBreakdownOpen] = useState(
        () => typeof window === 'undefined' || window.matchMedia('(min-width: 768px)').matches,
    );

    const [pasteText, setPasteText] = useState('');
    const [pasteRows, setPasteRows] = useState<ParsedFoodRow[]>([]);
    const [pasteError, setPasteError] = useState<string | null>(null);
    const [pasteOpen, setPasteOpen] = useState(false);

    const [libraryOpen, setLibraryOpen] = useState(false);
    const [foodDraft, setFoodDraft] = useState<Food>({
        name: '', serving_amount: 100, serving_unit: 'g', is_favorite: false,
    });

    useBootHold(isLoading);

    const goals = useMemo(
        () => latestGoals(
            parseGoalHistory(settings?.goal_history),
            (settings?.active_goals as ActiveGoals | undefined) ?? null,
        ),
        [settings],
    );

    const metrics = useMemo(
        () => nutritionMetricsFor(totals, entries, goals),
        [totals, entries, goals],
    );
    const score = useMemo(() => nutritionScoreFor(metrics), [metrics]);

    const groups = useMemo<BreakdownGroup[]>(() => {
        const macroMetrics = metrics.filter(metric => NUTRITION_MACRO_KEYS.includes(metric.key));
        const qualityMetrics = metrics.filter(metric => NUTRITION_QUALITY_KEYS.includes(metric.key));
        return [
            {
                key: 'macros',
                title: 'Macros',
                count: `${loggedCount(macroMetrics)}/${macroMetrics.length}`,
                chips: macroMetrics.map(chipFor),
            },
            {
                key: 'quality',
                title: 'Quality',
                count: `${loggedCount(qualityMetrics)}/${qualityMetrics.length}`,
                chips: qualityMetrics.map(chipFor),
            },
        ];
    }, [metrics]);

    const dateLabel = useMemo(
        () => new Date(date + 'T00:00:00').toLocaleDateString('en-US', {
            weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
        }),
        [date],
    );

    const invalidate = useCallback(async () => {
        await queryClient.invalidateQueries({ queryKey: queryKeys.foodEntriesRoot });
        await queryClient.invalidateQueries({ queryKey: queryKeys.dailyLogs });
    }, [queryClient]);

    const afterWrite = useCallback(async () => {
        await syncDailyLogFromFood(date);
        await invalidate();
    }, [date, invalidate]);

    const resetDraft = () => {
        setEditingId(null);
        setDraft(emptyDraft());
    };

    const openNew = (meal: FoodMeal) => {
        setEditingId(null);
        setDraft(emptyDraft(meal));
    };

    const openEdit = (entry: FoodEntry) => {
        if (!entry.id) return;
        setEditingId(entry.id);
        setDraft(draftFromEntry(entry));
    };

    const fillFromRow = (row: ParsedFoodRow) => {
        setEditingId(null);
        setDraft(draftFromRow(row));
    };

    const submitEntry = async () => {
        if (!draft.name.trim() || busy) return;
        setBusy(true);
        try {
            await saveFoodEntry({
                ...(editingId ? { id: editingId } : {}),
                log_date: date,
                meal: draft.meal,
                name: draft.name.trim(),
                quantity: num(draft.quantity) ?? 1,
                unit: draft.unit.trim() || null,
                calories: num(draft.calories),
                protein: num(draft.protein),
                carbs: num(draft.carbs),
                fat: num(draft.fat),
                fiber: num(draft.fiber),
                sugar: num(draft.sugar),
                sodium: num(draft.sodium),
                source: 'manual',
                sort_order: entries.length,
            });
            resetDraft();
            await afterWrite();
        } finally {
            setBusy(false);
        }
    };

    const removeEntry = (entry: FoodEntry) => {
        if (!entry.id) return;
        showConfirm({
            title: 'Delete this entry?',
            description: `${entry.name} will be removed from ${formatDayLabel(date)}.`,
            confirmLabel: 'Delete',
            danger: true,
            onConfirm: async () => {
                await deleteFoodEntry(entry.id!);
                await afterWrite();
            },
            onCancel: () => undefined,
        });
    };

    const addSavedFood = async (food: Food, meal: FoodMeal) => {
        await saveFoodEntry({
            log_date: date,
            meal,
            food_id: food.id ?? null,
            name: food.name,
            quantity: 1,
            unit: food.serving_unit,
            calories: food.calories ?? null,
            protein: food.protein ?? null,
            carbs: food.carbs ?? null,
            fat: food.fat ?? null,
            fiber: food.fiber ?? null,
            sugar: food.sugar ?? null,
            sodium: food.sodium ?? null,
            source: 'saved',
            sort_order: entries.length,
        });
        await afterWrite();
    };

    const submitFood = async () => {
        if (!foodDraft.name.trim() || busy) return;
        setBusy(true);
        try {
            await saveFood({ ...foodDraft, name: foodDraft.name.trim() });
            setFoodDraft({ name: '', serving_amount: 100, serving_unit: 'g', is_favorite: false });
            await queryClient.invalidateQueries({ queryKey: queryKeys.foods });
        } finally {
            setBusy(false);
        }
    };

    const removeFood = (food: Food) => {
        if (!food.id) return;
        showConfirm({
            title: 'Delete saved food?',
            description: 'Entries already logged keep their numbers; only the template is removed.',
            confirmLabel: 'Delete',
            danger: true,
            onConfirm: async () => {
                await deleteFood(food.id!);
                await queryClient.invalidateQueries({ queryKey: queryKeys.foods });
            },
            onCancel: () => undefined,
        });
    };

    const runParse = () => {
        const rows = parseFoodPaste(pasteText);
        if (rows.length === 0) {
            setPasteError('No food rows found. Paste a table, a list of lines, or JSON.');
            setPasteRows([]);
            return;
        }
        setPasteError(null);
        setPasteRows(rows);
        if (rows.length === 1) fillFromRow(rows[0]);
    };

    const applyPaste = async () => {
        if (pasteRows.length === 0 || busy) return;
        setBusy(true);
        try {
            await saveFoodEntries(pasteRows.map((row, index) => toFoodEntry(row, date, index) as FoodEntry));
            setPasteText('');
            setPasteRows([]);
            setPasteError(null);
            setPasteOpen(false);
            await afterWrite();
        } finally {
            setBusy(false);
        }
    };

    const fillTotalsFromPaste = async () => {
        const parsed = parseDayTotals(pasteText);
        if (!parsed) {
            setPasteError('Could not read a macro total from that text.');
            return;
        }
        setBusy(true);
        try {
            // A totals paste is one freehand row representing the whole day.
            await saveFoodEntry({
                log_date: date,
                meal: 'snack',
                name: 'Day total (pasted)',
                quantity: 1,
                unit: null,
                calories: parsed.calories,
                protein: parsed.protein,
                carbs: parsed.carbs,
                fat: parsed.fat,
                fiber: parsed.fiber,
                sugar: parsed.sugar,
                sodium: parsed.sodium,
                source: 'paste',
                raw_text: pasteText,
                sort_order: entries.length,
            });
            setPasteText('');
            setPasteRows([]);
            setPasteError(null);
            setPasteOpen(false);
            await afterWrite();
        } finally {
            setBusy(false);
        }
    };

    const isToday = date === today;

    return (
        <>
            <Title title="Nutrition" />
            <div className="daily-logs-page-wrapper">
                <div className="dashboard-section daily-logs-section">
                    <div className="daily-logs-card">
                        <div className="daily-log-score-col">
                            <div className="daily-score-daynav">
                                <div className="daily-log-daynav">
                                    <button
                                        type="button"
                                        className={`daily-log-daynav-btn${breakdownOpen ? ' daily-log-daynav-btn--on' : ''}`}
                                        onClick={() => setBreakdownOpen(open => !open)}
                                        data-tip={breakdownOpen ? 'Hide breakdown' : 'Show breakdown'}
                                        aria-label={breakdownOpen ? 'Hide breakdown' : 'Show breakdown'}
                                        aria-pressed={breakdownOpen}
                                    >
                                        <Rows3 size={14} aria-hidden="true" />
                                    </button>
                                    <button
                                        type="button"
                                        className="daily-log-daynav-btn"
                                        onClick={() => setDate(addDays(date, -1))}
                                        data-tip="Previous day"
                                        aria-label="Previous day"
                                    >
                                        <ChevronLeft size={15} />
                                    </button>
                                    <span className="daily-log-daynav-label" aria-live="polite">
                                        {formatDayLabel(date)}
                                    </span>
                                    <label className="daily-log-daynav-btn" data-tip="Pick a day">
                                        <Calendar size={14} aria-hidden="true" />
                                        <span className="sr-only">Pick a day</span>
                                        <input
                                            type="date"
                                            className="daily-log-daynav-input"
                                            value={date}
                                            max={today}
                                            onChange={event => {
                                                if (isDateString(event.target.value)) setDate(event.target.value);
                                            }}
                                        />
                                    </label>
                                    <button
                                        type="button"
                                        className="daily-log-daynav-btn"
                                        onClick={() => setDate(addDays(date, 1))}
                                        data-tip="Next day"
                                        aria-label="Next day"
                                        disabled={date >= today}
                                    >
                                        <ChevronRight size={15} />
                                    </button>
                                    {!isToday && (
                                        <button
                                            type="button"
                                            className="daily-log-daynav-btn"
                                            onClick={() => setDate(today)}
                                            data-tip="Go to today"
                                            aria-label="Go to today"
                                        >
                                            <CalendarCheck2 size={14} />
                                        </button>
                                    )}
                                </div>
                            </div>
                            <ScoreCard
                                score={score}
                                dateLabel={dateLabel}
                                expanded={breakdownOpen}
                                eyebrow="Nutrition"
                                groups={groups}
                            />
                        </div>

                        <div className="daily-log-form">
                            <div className="daily-log-main">
                                <div className="card puzzle-card">
                                    <div className="card-header">
                                        <h3 className="card-title">Day totals</h3>
                                        <span className="text-sm opacity-70 ml-2">
                                            {entries.length} {entries.length === 1 ? 'entry' : 'entries'}
                                        </span>
                                    </div>
                                    <div className="card-body">
                                        <div className="nutrition-summary">
                                            <div className="nutrition-kcal">
                                                <span className="nutrition-kcal-value">{Math.round(totals.calories)}</span>
                                                <span className="nutrition-kcal-unit">kcal</span>
                                            </div>
                                            <div className="nutrition-macros">
                                                <div className="nutrition-macro">
                                                    <span className="nutrition-macro-label">Protein</span>
                                                    <span className="nutrition-macro-value">{Math.round(totals.protein)} g</span>
                                                </div>
                                                <div className="nutrition-macro">
                                                    <span className="nutrition-macro-label">Carbs</span>
                                                    <span className="nutrition-macro-value">{Math.round(totals.carbs)} g</span>
                                                </div>
                                                <div className="nutrition-macro">
                                                    <span className="nutrition-macro-label">Fat</span>
                                                    <span className="nutrition-macro-value">{Math.round(totals.fat)} g</span>
                                                </div>
                                                <div className="nutrition-macro">
                                                    <span className="nutrition-macro-label">Fibre</span>
                                                    <span className="nutrition-macro-value">{Math.round(totals.fiber)} g</span>
                                                </div>
                                                <div className="nutrition-macro">
                                                    <span className="nutrition-macro-label">Sugar</span>
                                                    <span className="nutrition-macro-value">{Math.round(totals.sugar)} g</span>
                                                </div>
                                                <div className="nutrition-macro">
                                                    <span className="nutrition-macro-label">Sodium</span>
                                                    <span className="nutrition-macro-value">{fmt(totals.sodium)} mg</span>
                                                </div>
                                            </div>
                                        </div>
                                        <MacroBar totals={totals} />
                                    </div>
                                </div>

                                <div className="daily-log-puzzle">
                                    <div className="daily-log-col">
                                        {MEALS.filter((_, index) => index % 2 === 0).map(meal => {
                                            const mealEntries = entries.filter(entry => entry.meal === meal.id);
                                            const mealTotals = byMeal[meal.id];
                                            return (
                                                <div key={meal.id} className="card puzzle-card">
                                                    <div className="card-header">
                                                        <h3 className="card-title">{meal.label}</h3>
                                                        <span className="text-sm opacity-70 ml-2">{Math.round(mealTotals.calories)} kcal</span>
                                                        <button
                                                            type="button"
                                                            className="book-action-btn"
                                                            style={{ marginLeft: 'auto' }}
                                                            onClick={() => openNew(meal.id)}
                                                            data-tip={`Add to ${meal.label}`}
                                                            aria-label={`Add to ${meal.label}`}
                                                        >
                                                            <Plus size={14} />
                                                        </button>
                                                    </div>
                                                    <div className="card-body">
                                                        {mealEntries.length === 0 ? (
                                                            <p className="domain-empty">Nothing logged.</p>
                                                        ) : (
                                                            <ul className="nutrition-entries">
                                                                {mealEntries.map(entry => (
                                                                    <li key={entry.id} className="nutrition-entry">
                                                                        <button
                                                                            type="button"
                                                                            className="nutrition-entry-main"
                                                                            onClick={() => openEdit(entry)}
                                                                        >
                                                                            <span className="nutrition-entry-name">{entry.name}</span>
                                                                            <span className="nutrition-entry-meta">
                                                                                {entry.quantity !== 1 ? `${entry.quantity}${entry.unit ? ` ${entry.unit}` : ''} · ` : ''}
                                                                                {Math.round(entry.calories ?? 0)} kcal · P {Math.round(entry.protein ?? 0)} · C {Math.round(entry.carbs ?? 0)} · F {Math.round(entry.fat ?? 0)}
                                                                            </span>
                                                                        </button>
                                                                        <button
                                                                            type="button"
                                                                            className="domain-icon-btn domain-icon-btn--danger"
                                                                            onClick={() => removeEntry(entry)}
                                                                            aria-label={`Delete ${entry.name}`}
                                                                        >
                                                                            <Trash2 size={14} />
                                                                        </button>
                                                                    </li>
                                                                ))}
                                                            </ul>
                                                        )}
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                    <div className="daily-log-col">
                                        {MEALS.filter((_, index) => index % 2 === 1).map(meal => {
                                            const mealEntries = entries.filter(entry => entry.meal === meal.id);
                                            const mealTotals = byMeal[meal.id];
                                            return (
                                                <div key={meal.id} className="card puzzle-card">
                                                    <div className="card-header">
                                                        <h3 className="card-title">{meal.label}</h3>
                                                        <span className="text-sm opacity-70 ml-2">{Math.round(mealTotals.calories)} kcal</span>
                                                        <button
                                                            type="button"
                                                            className="book-action-btn"
                                                            style={{ marginLeft: 'auto' }}
                                                            onClick={() => openNew(meal.id)}
                                                            data-tip={`Add to ${meal.label}`}
                                                            aria-label={`Add to ${meal.label}`}
                                                        >
                                                            <Plus size={14} />
                                                        </button>
                                                    </div>
                                                    <div className="card-body">
                                                        {mealEntries.length === 0 ? (
                                                            <p className="domain-empty">Nothing logged.</p>
                                                        ) : (
                                                            <ul className="nutrition-entries">
                                                                {mealEntries.map(entry => (
                                                                    <li key={entry.id} className="nutrition-entry">
                                                                        <button
                                                                            type="button"
                                                                            className="nutrition-entry-main"
                                                                            onClick={() => openEdit(entry)}
                                                                        >
                                                                            <span className="nutrition-entry-name">{entry.name}</span>
                                                                            <span className="nutrition-entry-meta">
                                                                                {entry.quantity !== 1 ? `${entry.quantity}${entry.unit ? ` ${entry.unit}` : ''} · ` : ''}
                                                                                {Math.round(entry.calories ?? 0)} kcal · P {Math.round(entry.protein ?? 0)} · C {Math.round(entry.carbs ?? 0)} · F {Math.round(entry.fat ?? 0)}
                                                                            </span>
                                                                        </button>
                                                                        <button
                                                                            type="button"
                                                                            className="domain-icon-btn domain-icon-btn--danger"
                                                                            onClick={() => removeEntry(entry)}
                                                                            aria-label={`Delete ${entry.name}`}
                                                                        >
                                                                            <Trash2 size={14} />
                                                                        </button>
                                                                    </li>
                                                                ))}
                                                            </ul>
                                                        )}
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>

                            <div className="daily-log-habits daily-log-col">
                                <div className="card puzzle-card">
                                    <div className="card-header">
                                        <h3 className="card-title">{editingId ? 'Edit food' : 'Add food'}</h3>
                                        {editingId && (
                                            <button
                                                type="button"
                                                className="book-action-btn"
                                                style={{ marginLeft: 'auto' }}
                                                onClick={resetDraft}
                                                aria-label="Cancel edit"
                                            >
                                                <X size={14} />
                                            </button>
                                        )}
                                    </div>
                                    <div className="card-body">
                                        <div className="scored-input-wrap">
                                            <input
                                                className="scored-input"
                                                value={draft.name}
                                                onChange={event => setDraft({ ...draft, name: event.target.value })}
                                                placeholder=" "
                                                list="nutrition-saved-foods"
                                            />
                                            <label className="scored-input-label">Food</label>
                                            <datalist id="nutrition-saved-foods">
                                                {foods.map(food => <option key={food.id} value={food.name} />)}
                                            </datalist>
                                        </div>

                                        <div className="grid grid-cols-2 gap-4">
                                            <div>
                                                <label className="form-label" htmlFor="nutrition-meal">Meal</label>
                                                <select
                                                    id="nutrition-meal"
                                                    className="form-control"
                                                    value={draft.meal}
                                                    onChange={event => setDraft({ ...draft, meal: event.target.value as FoodMeal })}
                                                >
                                                    {MEALS.map(meal => <option key={meal.id} value={meal.id}>{meal.label}</option>)}
                                                </select>
                                            </div>
                                            <div className="scored-input-wrap">
                                                <input
                                                    className="scored-input"
                                                    inputMode="decimal"
                                                    value={draft.quantity}
                                                    onChange={event => setDraft({ ...draft, quantity: event.target.value })}
                                                    placeholder=" "
                                                />
                                                <label className="scored-input-label">Quantity</label>
                                            </div>
                                        </div>

                                        <div className="scored-input-wrap">
                                            <input
                                                className="scored-input"
                                                value={draft.unit}
                                                onChange={event => setDraft({ ...draft, unit: event.target.value })}
                                                placeholder=" "
                                            />
                                            <label className="scored-input-label">Unit <span className="scored-input-goal-inline">g</span></label>
                                        </div>

                                        <div className="grid grid-cols-2 gap-4">
                                            {NUTRIENT_FIELDS.map(field => (
                                                <div className="scored-input-wrap" key={String(field.key)}>
                                                    <input
                                                        className="scored-input"
                                                        inputMode="decimal"
                                                        value={String(draft[field.key])}
                                                        onChange={event => setDraft({ ...draft, [field.key]: event.target.value })}
                                                        placeholder=" "
                                                    />
                                                    <label className="scored-input-label">
                                                        {field.label}
                                                        <span className="scored-input-goal-inline">{field.hint}</span>
                                                    </label>
                                                </div>
                                            ))}
                                        </div>

                                        <div className="domain-actions">
                                            <button type="button" className="btn-secondary" onClick={resetDraft}>Clear</button>
                                            <button
                                                type="button"
                                                className="btn-primary"
                                                onClick={() => void submitEntry()}
                                                disabled={busy || !draft.name.trim()}
                                            >
                                                {editingId ? 'Save entry' : 'Add entry'}
                                            </button>
                                        </div>
                                    </div>
                                </div>

                                <div className="card puzzle-card">
                                    <div className="card-header">
                                        <h3 className="card-title">Paste a day</h3>
                                        <button
                                            type="button"
                                            className="book-action-btn"
                                            style={{ marginLeft: 'auto' }}
                                            onClick={() => setPasteOpen(open => !open)}
                                            aria-label={pasteOpen ? 'Hide paste' : 'Show paste'}
                                        >
                                            <ClipboardPaste size={14} />
                                        </button>
                                    </div>
                                    {pasteOpen && (
                                        <div className="card-body">
                                            <p className="domain-hint">
                                                One food per line, with a meal heading such as <code>Breakfast</code> to
                                                switch sections. A Markdown/CSV table, TSV or JSON works too. Read the
                                                paste first, then add the rows — or click one row to put it in the form.
                                            </p>
                                            <textarea
                                                className="form-control nutrition-paste"
                                                value={pasteText}
                                                onChange={event => {
                                                    setPasteText(event.target.value);
                                                    setPasteRows([]);
                                                    setPasteError(null);
                                                }}
                                                placeholder={'Breakfast\nOats 80 g | 300 | 10 | 50 | 6\nEggs 2 | 140 | 12 | 1 | 10'}
                                            />
                                            {pasteError && <p className="domain-error">{pasteError}</p>}
                                            <div className="domain-actions">
                                                <button
                                                    type="button"
                                                    className="btn-secondary"
                                                    onClick={() => void fillTotalsFromPaste()}
                                                    disabled={busy || !pasteText.trim()}
                                                >
                                                    Save as day total
                                                </button>
                                                <button
                                                    type="button"
                                                    className="btn-secondary"
                                                    onClick={runParse}
                                                    disabled={!pasteText.trim()}
                                                >
                                                    Read paste
                                                </button>
                                                <button
                                                    type="button"
                                                    className="btn-primary"
                                                    onClick={() => void applyPaste()}
                                                    disabled={busy || pasteRows.length === 0}
                                                >
                                                    Add {pasteRows.length || ''} rows
                                                </button>
                                            </div>

                                            {pasteRows.length > 0 && (
                                                <div className="nutrition-paste-preview">
                                                    <div className="nutrition-paste-head">
                                                        <span>
                                                            {pasteRows.length} rows · {Math.round(pasteRows.reduce((sum, row) => sum + (row.calories ?? 0), 0))} kcal
                                                        </span>
                                                        <button type="button" className="btn-link" onClick={() => setPasteRows([])}>
                                                            Clear preview
                                                        </button>
                                                    </div>
                                                    <ul>
                                                        {pasteRows.map((row, index) => (
                                                            <li key={`${row.name}-${index}`} className="nutrition-entry">
                                                                <button
                                                                    type="button"
                                                                    className="nutrition-entry-main"
                                                                    onClick={() => fillFromRow(row)}
                                                                    data-tip="Put this row in the form"
                                                                >
                                                                    <span className="nutrition-entry-name">{row.name}</span>
                                                                    <span className="nutrition-entry-meta">
                                                                        {row.meal} · {Math.round(row.calories ?? 0)} kcal · P {Math.round(row.protein ?? 0)} · C {Math.round(row.carbs ?? 0)} · F {Math.round(row.fat ?? 0)}
                                                                    </span>
                                                                </button>
                                                            </li>
                                                        ))}
                                                    </ul>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>

                                <div className="card puzzle-card">
                                    <div className="card-header">
                                        <h3 className="card-title">Saved foods</h3>
                                        <button
                                            type="button"
                                            className="btn-secondary"
                                            style={{ marginLeft: 'auto' }}
                                            onClick={() => setLibraryOpen(open => !open)}
                                        >
                                            {libraryOpen ? 'Hide' : 'Manage'}
                                        </button>
                                    </div>
                                    <div className="card-body">
                                        <p className="domain-hint">
                                            Your own reusable templates. A quick-add copies today's numbers into
                                            the log; editing a template never rewrites a day already saved.
                                        </p>
                                        {foods.length === 0 && (
                                            <p className="domain-empty">
                                                No saved foods yet. Add one below and it appears here for one-click logging.
                                            </p>
                                        )}
                                        <ul className="nutrition-lib">
                                            {foods.map(food => (
                                                <li key={food.id} className="nutrition-lib-item">
                                                    <div>
                                                        <span className="nutrition-lib-name">
                                                            {food.is_favorite && <Star size={12} aria-label="Favourite" />} {food.name}
                                                        </span>
                                                        <span className="nutrition-lib-meta">
                                                            {food.serving_amount} {food.serving_unit} · {Math.round(food.calories ?? 0)} kcal ·
                                                            P {Math.round(food.protein ?? 0)} · C {Math.round(food.carbs ?? 0)} · F {Math.round(food.fat ?? 0)}
                                                        </span>
                                                    </div>
                                                    <div className="nutrition-lib-actions">
                                                        {MEALS.map(meal => (
                                                            <button
                                                                key={meal.id}
                                                                type="button"
                                                                className="domain-chip domain-chip--sm"
                                                                onClick={() => void addSavedFood(food, meal.id)}
                                                                data-tip={`Add to ${meal.label}`}
                                                            >
                                                                + {meal.label[0]}
                                                            </button>
                                                        ))}
                                                        {libraryOpen && (
                                                            <button
                                                                type="button"
                                                                className="domain-icon-btn domain-icon-btn--danger"
                                                                onClick={() => removeFood(food)}
                                                                aria-label={`Delete ${food.name}`}
                                                            >
                                                                <Trash2 size={14} />
                                                            </button>
                                                        )}
                                                    </div>
                                                </li>
                                            ))}
                                        </ul>

                                        {libraryOpen && (
                                            <div className="nutrition-food-form">
                                                <div className="scored-input-wrap">
                                                    <input
                                                        className="scored-input"
                                                        value={foodDraft.name}
                                                        onChange={event => setFoodDraft({ ...foodDraft, name: event.target.value })}
                                                        placeholder=" "
                                                    />
                                                    <label className="scored-input-label">Food name</label>
                                                </div>
                                                <div className="grid grid-cols-2 gap-4">
                                                    <div className="scored-input-wrap">
                                                        <input
                                                            className="scored-input"
                                                            inputMode="decimal"
                                                            value={foodDraft.serving_amount}
                                                            onChange={event => setFoodDraft({ ...foodDraft, serving_amount: Number(event.target.value) || 0 })}
                                                            placeholder=" "
                                                        />
                                                        <label className="scored-input-label">Serving</label>
                                                    </div>
                                                    <div className="scored-input-wrap">
                                                        <input
                                                            className="scored-input"
                                                            value={foodDraft.serving_unit}
                                                            onChange={event => setFoodDraft({ ...foodDraft, serving_unit: event.target.value })}
                                                            placeholder=" "
                                                        />
                                                        <label className="scored-input-label">Unit</label>
                                                    </div>
                                                    {NUTRIENT_FIELDS.map(field => (
                                                        <div className="scored-input-wrap" key={`food-${String(field.key)}`}>
                                                            <input
                                                                className="scored-input"
                                                                inputMode="decimal"
                                                                value={foodDraft[field.key as keyof Food] == null ? '' : String(foodDraft[field.key as keyof Food])}
                                                                onChange={event => setFoodDraft({ ...foodDraft, [field.key]: num(event.target.value) })}
                                                                placeholder=" "
                                                            />
                                                            <label className="scored-input-label">
                                                                {field.label}
                                                                <span className="scored-input-goal-inline">{field.hint}</span>
                                                            </label>
                                                        </div>
                                                    ))}
                                                </div>
                                                <div className="domain-actions">
                                                    <label className="domain-check">
                                                        <input
                                                            type="checkbox"
                                                            checked={foodDraft.is_favorite}
                                                            onChange={event => setFoodDraft({ ...foodDraft, is_favorite: event.target.checked })}
                                                        />
                                                        Favourite
                                                    </label>
                                                    <button
                                                        type="button"
                                                        className="btn-primary"
                                                        onClick={() => void submitFood()}
                                                        disabled={busy || !foodDraft.name.trim()}
                                                    >
                                                        Save food
                                                    </button>
                                                </div>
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

export default NutritionPage;
