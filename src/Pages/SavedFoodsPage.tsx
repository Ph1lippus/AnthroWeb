import React, { useCallback, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Star, Trash2 } from 'lucide-react';
import Title from '../Components/Title';
import { formatDayLabel, isDateString, todayString } from '../utils/dates';
import { useConfirmModal } from '../hooks/useConfirmModal';
import { useBootHold } from '../services/bootScreen';
import {
    deleteFood, getFoods, saveFood, saveFoodEntry, syncDailyLogFromFood,
} from '../services/nutritionService';
import type { Food, FoodEntry, FoodMeal } from '../services/nutritionService';
import { volumeToMl } from '../utils/nutritionHydration';
import { foodUnitOptions } from '../utils/nutritionUnits';
import { decimalInput, fmt, NUTRIENT_FIELDS, num, withoutNulls } from '../utils/nutritionForm';
import type { NutrientFieldKey } from '../utils/nutritionForm';
import { queryKeys } from '../utils/queryKeys';

const MEALS: Array<{ id: FoodMeal; label: string }> = [
    { id: 'breakfast', label: 'Breakfast' },
    { id: 'lunch', label: 'Lunch' },
    { id: 'dinner', label: 'Dinner' },
    { id: 'snack', label: 'Snacks' },
    { id: 'water', label: 'Hydration' },
];

/** Numeric fields stay strings while typing so "16." is not coerced to "16"
 * before the decimals are entered. They are parsed to numbers on save. */
type FoodDraft = {
    name: string;
    serving_amount: string;
    serving_unit: string;
    hydration_ml: string;
    is_favorite: boolean;
} & Record<NutrientFieldKey, string>;

const emptyFood = (): FoodDraft => ({
    name: '', serving_amount: '100', serving_unit: 'g', hydration_ml: '',
    calories: '', protein: '', carbs: '', fat: '', fiber: '', sugar: '', sodium: '',
    is_favorite: false,
});

const str = (val: number | null | undefined): string => val == null ? '' : String(val);

const SavedFoodsPage: React.FC = () => {
    const today = todayString();
    const [searchParams] = useSearchParams();
    const date = searchParams.get('date') && isDateString(searchParams.get('date')!)
        ? searchParams.get('date')!
        : today;
    const dateLabel = formatDayLabel(date);

    const queryClient = useQueryClient();
    const { showConfirm } = useConfirmModal();
    const { data: foods = [], isLoading } = useQuery({
        queryKey: queryKeys.foods,
        queryFn: getFoods,
        staleTime: 60_000,
    });

    const [foodDraft, setFoodDraft] = useState<FoodDraft>(emptyFood);
    const [busy, setBusy] = useState(false);

    useBootHold(isLoading);

    const [editingId, setEditingId] = useState<string | null>(null);

    const unitOptions = useMemo(
        () => foodUnitOptions(foods.map(food => food.serving_unit)),
        [foods],
    );

    const startEdit = (food: Food) => {
        setEditingId(food.id ?? null);
        setFoodDraft({
            name: food.name,
            serving_amount: String(food.serving_amount),
            serving_unit: food.serving_unit,
            hydration_ml: str(food.hydration_ml),
            is_favorite: food.is_favorite ?? false,
            calories: str(food.calories),
            protein: str(food.protein),
            carbs: str(food.carbs),
            fat: str(food.fat),
            fiber: str(food.fiber),
            sugar: str(food.sugar),
            sodium: str(food.sodium),
        });
    };

    const updateDecimal = (key: keyof FoodDraft, value: string) => {
        const next = decimalInput(value);
        if (next != null) setFoodDraft(current => ({ ...current, [key]: next }));
    };

    const invalidate = useCallback(async () => {
        await queryClient.invalidateQueries({ queryKey: queryKeys.foods });
        await queryClient.invalidateQueries({ queryKey: queryKeys.foodEntriesRoot });
        await queryClient.invalidateQueries({ queryKey: queryKeys.dailyLogs });
    }, [queryClient]);

    /** A quick-add copies today's numbers into the log; editing a template never
     * rewrites a day already saved. */
    const addSavedFood = async (food: Food, meal: FoodMeal) => {
        if (busy) return;
        setBusy(true);
        try {
            await saveFoodEntry(withoutNulls({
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
                hydration_ml: food.hydration_ml ?? volumeToMl(food.serving_amount, food.serving_unit),
                source: 'saved',
                sort_order: 0,
            } as FoodEntry));
            await syncDailyLogFromFood(date);
            await invalidate();
        } finally {
            setBusy(false);
        }
    };

    const servingAmount = num(foodDraft.serving_amount);

    const submitFood = async () => {
        if (!foodDraft.name.trim() || !servingAmount || servingAmount <= 0 || busy) return;
        setBusy(true);
        try {
            await saveFood(withoutNulls({
                ...(editingId ? { id: editingId } : {}),
                name: foodDraft.name.trim(),
                serving_amount: servingAmount,
                serving_unit: foodDraft.serving_unit,
                hydration_ml: num(foodDraft.hydration_ml),
                calories: num(foodDraft.calories),
                protein: num(foodDraft.protein),
                carbs: num(foodDraft.carbs),
                fat: num(foodDraft.fat),
                fiber: num(foodDraft.fiber),
                sugar: num(foodDraft.sugar),
                sodium: num(foodDraft.sodium),
                is_favorite: foodDraft.is_favorite,
            }));
            setFoodDraft(emptyFood());
            setEditingId(null);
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

    const nutritionBackHref = `/Nutrition${date === today ? '' : `?date=${date}`}`;

    return (
        <>
            <Title title="Saved Foods" />
            <div className="daily-logs-page-wrapper">
                <div className="dashboard-section daily-logs-section">
                    <div className="saved-foods-page domain-form-ui">
                        <div className="saved-foods-top">
                            <Link to={nutritionBackHref} className="btn-secondary saved-foods-back">
                                <ArrowLeft size={14} aria-hidden="true" /> Back to Nutrition
                            </Link>
                            <span className="saved-foods-date">Quick-add logs to {dateLabel}</span>
                        </div>

                        <div className="daily-log-form saved-foods-layout">
                            <div className="card puzzle-card">
                                <div className="card-header">
                                    <h3 className="card-title">Saved foods</h3>
                                    <span className="text-sm opacity-70 ml-2">{foods.length} {foods.length === 1 ? 'food' : 'foods'}</span>
                                </div>
                                <div className="card-body">
                                    <p className="domain-hint">
                                        Your own reusable templates. Use the meal chips to log a serving straight
                                        into a day; editing a template never rewrites a day already saved.
                                    </p>
                                    {foods.length === 0 && (
                                        <p className="domain-empty">
                                            No saved foods yet. Add one on the right and it appears here for one-click logging.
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
                                                        {fmt(Number(food.serving_amount), 2)} {food.serving_unit} · {fmt(Number(food.calories ?? 0), 2)} kcal ·
                                                        P {fmt(Number(food.protein ?? 0), 2)} · C {fmt(Number(food.carbs ?? 0), 2)} · F {fmt(Number(food.fat ?? 0), 2)}
                                                    </span>
                                                </div>
                                                <div className="nutrition-lib-actions">
                                                    {MEALS.map(meal => (
                                                        <button
                                                            key={meal.id}
                                                            type="button"
                                                            className="domain-chip domain-chip--sm"
                                                            onClick={() => void addSavedFood(food, meal.id)}
                                                            disabled={busy}
                                                            data-tip={`Add to ${meal.label} on ${dateLabel}`}
                                                            aria-label={`Add ${food.name} to ${meal.label} on ${dateLabel}`}
                                                        >
                                                            + {meal.label[0]}
                                                        </button>
                                                    ))}
                                                    <button
                                                        type="button"
                                                        className="domain-icon-btn"
                                                        onClick={() => startEdit(food)}
                                                        aria-label={`Edit ${food.name}`}
                                                    >
                                                        <span className="sr-only">Edit</span>
                                                        ✏️
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="domain-icon-btn domain-icon-btn--danger"
                                                        onClick={() => removeFood(food)}
                                                        aria-label={`Delete ${food.name}`}
                                                    >
                                                        <Trash2 size={14} />
                                                    </button>
                                                </div>
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            </div>

                            <div className="card puzzle-card saved-foods-card">
                                <div className="card-header">
                                    <h3 className="card-title">{editingId ? 'Edit food' : 'New saved food'}</h3>
                                    {editingId && (
                                        <button className="btn-secondary" onClick={() => { setEditingId(null); setFoodDraft(emptyFood()); }}>Cancel</button>
                                    )}
                                </div>
                                <div className="card-body">
                                    <div className="grid grid-cols-2 nutrition-fields-grid">
                                        <div className="scored-input-wrap nutrition-food-name">
                                            <input
                                                className="scored-input"
                                                value={foodDraft.name}
                                                onChange={event => setFoodDraft({ ...foodDraft, name: event.target.value })}
                                                placeholder=" "
                                            />
                                            <label className="scored-input-label">Food name</label>
                                        </div>
                                        <div className="scored-input-wrap">
                                            <input
                                                className="scored-input"
                                                inputMode="decimal"
                                                value={foodDraft.serving_amount}
                                                onChange={event => updateDecimal('serving_amount', event.target.value)}
                                                placeholder=" "
                                            />
                                            <label className="scored-input-label">Serving</label>
                                        </div>
                                        <div className="scored-input-wrap">
                                            <select
                                                id="saved-food-unit"
                                                className="scored-input"
                                                value={foodDraft.serving_unit}
                                                onChange={event => setFoodDraft({ ...foodDraft, serving_unit: event.target.value })}
                                            >
                                                {unitOptions.map(option => (
                                                    <option key={option.value} value={option.value}>{option.label}</option>
                                                ))}
                                            </select>
                                            <label className="scored-input-label" htmlFor="saved-food-unit">Unit</label>
                                        </div>
                                        <div className="scored-input-wrap">
                                            <input
                                                className="scored-input"
                                                inputMode="decimal"
                                                value={foodDraft.hydration_ml}
                                                onChange={event => updateDecimal('hydration_ml', event.target.value)}
                                                placeholder=" "
                                            />
                                            <label className="scored-input-label">Hydration <span className="scored-input-goal-inline">ml · auto (optional)</span></label>
                                        </div>
                                        {NUTRIENT_FIELDS.map(field => (
                                            <div className="scored-input-wrap" key={`food-${field.key}`}>
                                                <input
                                                    className="scored-input"
                                                    inputMode="decimal"
                                                    value={foodDraft[field.key]}
                                                    onChange={event => updateDecimal(field.key, event.target.value)}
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
                                            disabled={busy || !foodDraft.name.trim() || !servingAmount || servingAmount <= 0}
                                        >
                                            Save food
                                        </button>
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

export default SavedFoodsPage;
