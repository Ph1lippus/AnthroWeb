import React, { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import {
    BookMarked, Calendar, CalendarCheck2, Check, ChevronLeft, ChevronRight,
    ClipboardPaste, Copy, Minus, Plus, Trash2, X, Camera,
} from 'lucide-react';
import jsQR from 'jsqr';
import Title from '../Components/Title';
import ConfirmModal from '../Components/ConfirmModal';
import ScoreCard from '../Components/DailyLog/ScoreCard';
import type { BreakdownGroup } from '../Components/DailyLog/BreakdownPanel';
import { addDays, formatDayLabel, isDateString, todayString } from '../utils/dates';
import { useNutrition } from '../hooks/useNutrition';
import { useUserSettings } from '../hooks/useUserSettings';
import {
    deleteFoodEntry, saveFoodEntries, saveFoodEntry, syncDailyLogFromFood, fetchFoodByBarcode,
} from '../services/nutritionService';
import type { Food, FoodEntry, FoodMeal, NutritionTotals } from '../services/nutritionService';
import { parseDayTotals, parseFoodPaste, toFoodEntry } from '../utils/nutritionParse';
import { formatNutritionDayForCopy } from '../utils/nutritionCopy';
import { copyTextToClipboard } from '../utils/exportFiles';
import {
    hydrationForEntry, normalizeUnit, VOLUME_UNIT_ML, volumeToMl,
} from '../utils/nutritionHydration';
import {
    NUTRITION_CORE_KEYS, NUTRITION_QUALITY_KEYS, nutritionMetricsFor, nutritionScoreFor,
} from '../utils/nutritionScore';
import type { NutritionMetric } from '../utils/nutritionScore';
import { decimalInput, NUTRIENT_FIELDS, fmt, num, str, withoutNulls } from '../utils/nutritionForm';
import type { EntryDraft, NutrientFieldKey } from '../utils/nutritionForm';
import { getScoreColor } from '../utils/dailyScoring';
import type { ActiveGoals } from '../utils/dailyScoring';
import { latestGoals, parseGoalHistory } from '../utils/goalHistory';
import { queryKeys } from '../utils/queryKeys';
import { useBootHold } from '../services/bootScreen';
import { useConfirmModal } from '../hooks/useConfirmModal';
import { useNotice } from '../Components/Feedback/useNotice';

const MEALS: Array<{ id: FoodMeal; label: string }> = [
    { id: 'breakfast', label: 'Breakfast' },
    { id: 'lunch', label: 'Lunch' },
    { id: 'dinner', label: 'Dinner' },
    { id: 'snack', label: 'Snacks' },
    { id: 'water', label: 'Hydration' },
];

const emptyDraft = (meal: FoodMeal = 'breakfast'): EntryDraft => ({
    meal, name: '', quantity: '1', unit: '',
    calories: '', protein: '', carbs: '', fat: '', fiber: '', sugar: '', sodium: '',
    hydration_ml: '',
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
    hydration_ml: str(entry.hydration_ml),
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

/** The breakdown shows scores only; the actual kcal/macro numbers live in Day totals. */
const chipFor = (metric: NutritionMetric) => {
    if (metric.value == null || !metric.score.logged) {
        return { key: metric.key, label: metric.label, value: '-', tone: 'missing' as const };
    }
    return {
        key: metric.key,
        label: metric.label,
        value: String(metric.score.score),
        tone: 'value' as const,
        color: getScoreColor(metric.score.score),
    };
};

const loggedCount = (metrics: NutritionMetric[]): number =>
    metrics.filter(metric => metric.score.logged).length;

/** Null when no entry in the day recorded that nutrient, so the UI can say
 * "not logged" instead of showing a misleading 0. */
const valueOf = (metrics: NutritionMetric[], key: NutritionMetric['key']): number | null =>
    metrics.find(metric => metric.key === key)?.value ?? null;

const roundScaled = (value: number): number => Math.round(value * 100) / 100;

const NutritionPage: React.FC = () => {
    const today = todayString();
    const [searchParams] = useSearchParams();
    const [date, setDate] = useState(() => {
        const param = searchParams.get('date');
        return param && isDateString(param) ? param : today;
    });
    const queryClient = useQueryClient();
    const { showConfirm } = useConfirmModal();
    const { notify } = useNotice();
    const { settings } = useUserSettings();
    const { foods, entries, totals, byMeal, isLoading } = useNutrition(date);

    const [draft, setDraft] = useState<EntryDraft>(emptyDraft());
    const [editingId, setEditingId] = useState<string | null>(null);
    const [selectedFoodId, setSelectedFoodId] = useState<string | null>(null);
    const [searchFocused, setSearchFocused] = useState(false);
    const [busy, setBusy] = useState(false);
    const [isLocked, setIsLocked] = useState(false);
    const [lockBase, setLockBase] = useState<{ quantity: number; values: EntryDraft } | null>(null);
    const searchRef = useRef<HTMLDivElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const [pasteOpen, setPasteOpen] = useState(false);
    const [pasteText, setPasteText] = useState('');
    const [pasteError, setPasteError] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);
    const copyTimer = useRef<number | null>(null);

    useBootHold(isLoading);

    useEffect(() => () => {
        if (copyTimer.current != null) window.clearTimeout(copyTimer.current);
    }, []);

    useEffect(() => {
        if (!searchFocused) return;
        const onPointerDown = (event: MouseEvent) => {
            if (searchRef.current && !searchRef.current.contains(event.target as Node)) {
                setSearchFocused(false);
            }
        };
        document.addEventListener('mousedown', onPointerDown);
        return () => document.removeEventListener('mousedown', onPointerDown);
    }, [searchFocused]);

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
        const coreMetrics = metrics.filter(metric => NUTRITION_CORE_KEYS.includes(metric.key));
        const qualityMetrics = metrics.filter(metric => NUTRITION_QUALITY_KEYS.includes(metric.key));
        return [
            {
                key: 'macros',
                title: 'Macros & hydration',
                count: `${loggedCount(coreMetrics)}/${coreMetrics.length}`,
                chips: coreMetrics.map(chipFor),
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

    const matchingFoods = useMemo(() => {
        const query = draft.name.trim().toLowerCase();
        if (!query || selectedFoodId) return [];
        return foods.filter(food => food.name.toLowerCase().includes(query));
    }, [foods, draft.name, selectedFoodId]);

    const [scannerOpen, setScannerOpen] = useState(false);
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const mediaStreamRef = useRef<MediaStream | null>(null);
    const scanningRef = useRef(false);

    const startBarcodeScan = async () => {
        if (!('BarcodeDetector' in window)) {
            alert('Live camera barcode scanning requires the BarcodeDetector API, which is supported in Chrome, Android WebView, and modern mobile browsers. You can also upload a barcode image using the upload button.');
            return;
        }
        setScannerOpen(true);
        scanningRef.current = true;

        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: 'environment' }
            });
            mediaStreamRef.current = stream;

            const formats = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'codabar', 'qr_code', 'data_matrix'];
            const detector = new (window as any).BarcodeDetector({ formats });

            const scanFrame = async () => {
                if (!scanningRef.current) return;
                const video = videoRef.current;
                // The scanner modal renders asynchronously, so the <video>
                // element may not exist yet when the stream arrives (or the
                // stream may arrive before the modal mounts). Attach it here,
                // idempotently, so the preview shows up in either order.
                if (video && mediaStreamRef.current && video.srcObject !== mediaStreamRef.current) {
                    video.srcObject = mediaStreamRef.current;
                    void video.play().catch(() => { /* muted + playsInline, so this should not reject */ });
                }
                if (video && video.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA) {
                    try {
                        const results = await detector.detect(video);
                        if (results && results.length > 0) {
                            const barcode = results[0].rawValue;
                            stopBarcodeScan();
                            await handleBarcode(barcode);
                            return;
                        }
                    } catch (err) {
                        // ignore frame detection errors during continuous scanning
                    }
                }
                if (scanningRef.current) {
                    requestAnimationFrame(scanFrame);
                }
            };

            requestAnimationFrame(scanFrame);
        } catch (err) {
            console.error('Error accessing camera:', err);
            alert('Unable to access camera. Please check camera permissions or upload a barcode image.');
            stopBarcodeScan();
        }
    };

    const stopBarcodeScan = () => {
        scanningRef.current = false;
        if (mediaStreamRef.current) {
            mediaStreamRef.current.getTracks().forEach(track => track.stop());
            mediaStreamRef.current = null;
        }
        if (videoRef.current) {
            videoRef.current.srcObject = null;
        }
        setScannerOpen(false);
    };

    // Stop the camera if the page unmounts mid-scan (e.g. user navigates
    // away while the scanner is open), otherwise the stream stays live and
    // the camera indicator stays on.
    useEffect(() => {
        return () => {
            scanningRef.current = false;
            if (mediaStreamRef.current) {
                mediaStreamRef.current.getTracks().forEach(track => track.stop());
                mediaStreamRef.current = null;
            }
        };
    }, []);

    const handleFileUpload = async (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (e) => {
            const img = new Image();
            img.onload = async () => {
                let barcodeValue: string | null = null;

                // 1. Try native BarcodeDetector first (supports EAN-13, UPC-A, UPC-E, EAN-8, Code 128, etc.)
                if ('BarcodeDetector' in window) {
                    try {
                        const formats = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'codabar', 'qr_code', 'data_matrix'];
                        const detector = new (window as any).BarcodeDetector({ formats });
                        const results = await detector.detect(img);
                        if (results && results.length > 0) {
                            barcodeValue = results[0].rawValue;
                        }
                    } catch (err) {
                        console.warn('BarcodeDetector error on image:', err);
                    }
                }

                // 2. Fallback to jsQR if BarcodeDetector didn't find anything or isn't supported (for QR codes)
                if (!barcodeValue) {
                    const canvas = document.createElement('canvas');
                    canvas.width = img.width;
                    canvas.height = img.height;
                    const ctx = canvas.getContext('2d');
                    if (ctx) {
                        ctx.drawImage(img, 0, 0);
                        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                        const code = jsQR(imageData.data, imageData.width, imageData.height);
                        if (code) {
                            barcodeValue = code.data;
                        }
                    }
                }

                if (barcodeValue) {
                    await handleBarcode(barcodeValue);
                } else {
                    alert('No barcode found in image. Please ensure the barcode (UPC/EAN/QR) is clear and well-lit.');
                }
            };
            img.src = e.target?.result as string;
        };
        reader.readAsDataURL(file);
    };

    const handleBarcode = async (barcode: string) => {
        setBusy(true);
        try {
            const food = await fetchFoodByBarcode(barcode);
            if (food) {
                setDraft(current => ({
                    ...current,
                    name: food.name,
                    quantity: String(food.serving_amount),
                    unit: food.serving_unit,
                    calories: str(food.calories),
                    protein: str(food.protein),
                    carbs: str(food.carbs),
                    fat: str(food.fat),
                    fiber: str(food.fiber),
                    sugar: str(food.sugar),
                    sodium: str(food.sodium),
                }));
                setSelectedFoodId(food.id ?? null);
            } else {
                alert('Food not found.');
            }
        } finally {
            setBusy(false);
        }
    };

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
        setSelectedFoodId(null);
        setSearchFocused(false);
        setIsLocked(false);
        setLockBase(null);
        setDraft(emptyDraft());
    };

    /** Same 2-decimal guard as the saved-food form, including a trailing ".". */
    const updateDecimal = (key: keyof EntryDraft, value: string) => {
        const next = decimalInput(value);
        if (next == null) return;
        const updated = { ...draft, [key]: next };
        setDraft(updated);
        // While locked, manual edits re-baseline the snapshot at the current
        // quantity so later quantity changes stay proportional to what the
        // user just typed instead of snapping back to stale numbers.
        if (isLocked) {
            const qty = num(updated.quantity);
            if (qty != null && qty > 0) {
                setLockBase({ quantity: qty, values: updated });
            }
        }
    };

    /** Manual quantity edits for a linked saved food should scale its nutrient
     * values from the saved serving, so typing "180" for a 100 ml food gives
     * 1.8x the values instead of leaving them stale. Custom (unlinked) items
     * keep their hand-entered values unless Lock is on: with Lock enabled the
     * current values are treated as the base and changing the quantity scales
     * every number proportionally, exactly like the saved-food behavior. */
    const handleQuantityChange = (value: string) => {
        const next = decimalInput(value);
        if (next == null) return;
        const newQty = num(next);
        setDraft(current => {
            const updated = { ...current, quantity: next };
            if (newQty == null || newQty <= 0) return updated;

            // Linked saved food: scale from its saved serving (existing behavior).
            if (selectedFoodId) {
                const linked = foods.find(food => food.id === selectedFoodId);
                const sameUnit = !!linked && normalizeUnit(linked.serving_unit) === normalizeUnit(current.unit);

                if (linked && linked.serving_amount > 0 && sameUnit) {
                    const factor = newQty / linked.serving_amount;
                    const scaleFrom = (base: number | null | undefined): string => {
                        if (base == null) return '';
                        return String(roundScaled(base * factor));
                    };
                    updated.hydration_ml = scaleFrom(linked.hydration_ml ?? volumeToMl(linked.serving_amount, linked.serving_unit));
                    updated.calories = scaleFrom(linked.calories);
                    updated.protein = scaleFrom(linked.protein);
                    updated.carbs = scaleFrom(linked.carbs);
                    updated.fat = scaleFrom(linked.fat);
                    updated.fiber = scaleFrom(linked.fiber);
                    updated.sugar = scaleFrom(linked.sugar);
                    updated.sodium = scaleFrom(linked.sodium);
                    return updated;
                }
            }

            // Locked custom entry: scale every number from the snapshot taken
            // when Lock was clicked, so typing "180" for a 100 g food always
            // gives exactly 1.8x regardless of what's typed in between.
            if (isLocked && lockBase && lockBase.quantity > 0) {
                const factor = newQty / lockBase.quantity;
                const scaleFromBase = (base: string): string => {
                    if (!base.trim()) return base;
                    const parsed = num(base);
                    return parsed == null ? base : String(roundScaled(parsed * factor));
                };
                updated.hydration_ml = scaleFromBase(lockBase.values.hydration_ml);
                for (const field of NUTRIENT_FIELDS) {
                    updated[field.key] = scaleFromBase(lockBase.values[field.key]);
                }
                return updated;
            }

            return updated;
        });
    };

    const openNew = (meal: FoodMeal) => {
        setEditingId(null);
        setSelectedFoodId(null);
        setSearchFocused(false);
        setIsLocked(false);
        setLockBase(null);
        setDraft({
            ...emptyDraft(meal),
            name: meal === 'water' ? 'Water' : '',
            unit: meal === 'water' ? 'ml' : '',
            quantity: meal === 'water' ? '300' : '1',
            hydration_ml: meal === 'water' ? '300' : '1',
        });
    };

    const openEdit = (entry: FoodEntry) => {
        if (!entry.id) return;
        setEditingId(entry.id);
        setSelectedFoodId(entry.food_id ?? null);
        setSearchFocused(false);
        setIsLocked(false);
        setLockBase(null);
        setDraft(draftFromEntry(entry));
    };

    const applySavedFood = (food: Food) => {
        setSelectedFoodId(food.id ?? null);
        setSearchFocused(false);
        setIsLocked(false);
        setLockBase(null);
        setDraft(current => ({
            ...current,
            name: food.name,
            quantity: String(food.serving_amount || 1),
            unit: food.serving_unit,
            hydration_ml: str(food.hydration_ml ?? volumeToMl(food.serving_amount, food.serving_unit)),
            calories: str(food.calories),
            protein: str(food.protein),
            carbs: str(food.carbs),
            fat: str(food.fat),
            fiber: str(food.fiber),
            sugar: str(food.sugar),
            sodium: str(food.sodium),
        }));
    };

    /** Locks the current draft as the base: from now on, quantity changes
     * scale every nutrient and hydration proportionally from the values
     * present when Lock was clicked. Works for custom (unlinked) foods. */
    const toggleLock = () => {
        if (isLocked) {
            setIsLocked(false);
            setLockBase(null);
            return;
        }
        const qty = num(draft.quantity);
        if (qty == null || qty <= 0) return;
        setIsLocked(true);
        setLockBase({ quantity: qty, values: { ...draft } });
    };

    const payloadFor = (source: EntryDraft, id: string | null, preserveMeta = false): FoodEntry => {
        const existing = id ? entries.find(entry => entry.id === id) : undefined;
        return {
            ...(id ? { id } : {}),
            log_date: date,
            meal: source.meal,
            name: source.name.trim(),
            quantity: num(source.quantity) ?? 1,
            unit: source.unit.trim() || (source.meal === 'water' ? 'ml' : null),
            calories: num(source.calories),
            protein: num(source.protein),
            carbs: num(source.carbs),
            fat: num(source.fat),
            fiber: num(source.fiber),
            sugar: num(source.sugar),
            sodium: num(source.sodium),
            hydration_ml: num(source.hydration_ml),
            food_id: preserveMeta ? selectedFoodId ?? existing?.food_id ?? null : selectedFoodId,
            source: preserveMeta
                ? existing?.source ?? 'manual'
                : selectedFoodId ? 'saved' : 'manual',
            sort_order: existing?.sort_order ?? entries.length,
        };
    };

    const submitEntry = async () => {
        if (!draft.name.trim() || busy) return;
        setBusy(true);
        try {
            const payload = payloadFor(draft, editingId);
            // An update sends nulls to clear fields; an insert leaves them out.
            await saveFoodEntry(editingId ? payload : withoutNulls(payload));
            resetDraft();
            await afterWrite();
        } finally {
            setBusy(false);
        }
    };

    /** One serving of a linked saved food, 50 g/ml for a typed volume or weight,
     *  or 1 for everything else. */
    const quantityStep = useMemo(() => {
        const linked = selectedFoodId ? foods.find(food => food.id === selectedFoodId) : undefined;
        if (linked && linked.serving_amount > 0
            && normalizeUnit(linked.serving_unit) === normalizeUnit(draft.unit)) {
            return linked.serving_amount;
        }
        const unit = normalizeUnit(draft.unit);
        if (VOLUME_UNIT_ML[unit] || unit === 'g' || unit === 'gram' || unit === 'grams') return 50;
        return 1;
    }, [selectedFoodId, foods, draft.unit]);

    /** A linked saved food has per-serving values, so stepping its quantity
     * scales the nutrients and hydration with it. A custom item's values were
     * typed by hand, so stepping only changes the quantity and leaves them as
     * entered -- UNLESS Lock is on, in which case the values are scaled
     * proportionally from the Lock snapshot. */
    const stepQuantity = async (delta: number) => {
        if (busy) return;
        const currentQty = num(draft.quantity) ?? 1;
        const nextQty = currentQty + delta * quantityStep;
        if (nextQty <= 0) return;
        const next: EntryDraft = {
            ...draft,
            quantity: String(roundScaled(nextQty)),
        };
        if (selectedFoodId) {
            const factor = nextQty / currentQty;
            const scale = (value: string): string => {
                if (!value.trim()) return value;
                const parsed = num(value);
                return parsed == null ? value : String(roundScaled(parsed * factor));
            };
            next.hydration_ml = scale(draft.hydration_ml);
            for (const field of NUTRIENT_FIELDS) {
                next[field.key] = scale(draft[field.key]);
            }
        } else if (isLocked && lockBase && lockBase.quantity > 0) {
            // Scale from the Lock snapshot so that stepping always respects
            // the base quantity set when Lock was clicked.
            const factor = nextQty / lockBase.quantity;
            const scale = (value: string): string => {
                if (!value.trim()) return value;
                const parsed = num(value);
                return parsed == null ? value : String(roundScaled(parsed * factor));
            };
            next.hydration_ml = scale(lockBase.values.hydration_ml);
            for (const field of NUTRIENT_FIELDS) {
                next[field.key] = scale(lockBase.values[field.key]);
            }
        }
        setDraft(next);
        // While editing an existing entry, commit the new quantity straight away
        // so the meal list, Day totals and breakdown stay in sync.
        if (editingId && draft.name.trim()) {
            setBusy(true);
            try {
                await saveFoodEntry(payloadFor(next, editingId, true));
                await afterWrite();
            } finally {
                setBusy(false);
            }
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

    const applyPaste = async (): Promise<boolean> => {
        const source = pasteText.trim();
        if (!source || busy) return false;

        const rows = parseFoodPaste(source);
        if (rows.length > 0) {
            setBusy(true);
            try {
                await saveFoodEntries(rows.map((row, index) => toFoodEntry(row, date, index) as FoodEntry));
                setPasteText('');
                setPasteError(null);
                setPasteOpen(false);
                await afterWrite();
                return true;
            } finally {
                setBusy(false);
            }
        }

        const parsed = parseDayTotals(source);
        if (parsed) {
            setBusy(true);
            try {
                // A totals paste is one freehand row representing the whole day.
                await saveFoodEntry(withoutNulls({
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
                    raw_text: source,
                    sort_order: entries.length,
                }));
                setPasteText('');
                setPasteError(null);
                setPasteOpen(false);
                await afterWrite();
                return true;
            } finally {
                setBusy(false);
            }
        }

        setPasteError('Could not read that paste. Use one food per line, or paste day totals.');
        return false;
    };

    const openPasteModal = () => {
        setPasteError(null);
        setPasteOpen(true);
    };

    const closePasteModal = () => {
        if (busy) return;
        setPasteOpen(false);
        setPasteText('');
        setPasteError(null);
    };

    const copyDay = async () => {
        if (!entries.length) {
            notify('info', 'Nothing to copy for this day.');
            return;
        }
        const ok = await copyTextToClipboard(formatNutritionDayForCopy(entries));
        if (!ok) {
            notify('error', 'Could not copy the day to the clipboard.');
            return;
        }
        setCopied(true);
        notify('success', `Copied ${entries.length} food ${entries.length === 1 ? 'entry' : 'entries'} to clipboard.`);
        if (copyTimer.current != null) window.clearTimeout(copyTimer.current);
        copyTimer.current = window.setTimeout(() => setCopied(false), 1800);
    };

    const isToday = date === today;
    const savedFoodsHref = `/Nutrition/Saved-Foods${isToday ? '' : `?date=${date}`}`;

    const nutrientWrap = (key: NutrientFieldKey) => {
        const field = NUTRIENT_FIELDS.find(item => item.key === key)!;
        return (
            <div className="scored-input-wrap" key={key}>
                <input
                    className="scored-input"
                    inputMode="decimal"
                    value={draft[key]}
                    onChange={event => updateDecimal(key, event.target.value)}
                    placeholder=" "
                />
                <label className="scored-input-label">{field.label}</label>
            </div>
        );
    };

    return (
        <>
            <Title title="Nutrition" />
            <div className="daily-logs-page-wrapper">
                <div className="dashboard-section daily-logs-section">
                    <div className="daily-logs-card nutrition-card">
                        <div className="daily-log-score-col">
                            <div className="daily-score-daynav">
                                <div className="daily-log-daynav">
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
                                    <button
                                        type="button"
                                        className="daily-log-daynav-btn"
                                        onClick={openPasteModal}
                                        data-tip="Paste a day"
                                        aria-label="Paste a day"
                                    >
                                        <ClipboardPaste size={14} aria-hidden="true" />
                                    </button>
                                    <Link
                                        to={savedFoodsHref}
                                        className="daily-log-daynav-btn"
                                        data-tip="Saved foods"
                                        aria-label="Saved foods"
                                    >
                                        <BookMarked size={14} aria-hidden="true" />
                                    </Link>
                                    <button
                                        type="button"
                                        className="daily-log-daynav-btn"
                                        onClick={() => { void copyDay(); }}
                                        data-tip={copied ? 'Copied' : 'Copy day'}
                                        aria-label={copied ? 'Day copied' : 'Copy day'}
                                    >
                                        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                                    </button>
                                </div>
                            </div>
                            <ScoreCard
                                score={score}
                                dateLabel={dateLabel}
                                expanded
                                eyebrow="Nutrition"
                                groups={groups}
                            />

                            <div className="daily-log-form nutrition-add-form domain-form-ui">
                                <div className="card puzzle-card nutrition-add-card">
                                    <div className="card-header">
                                        <h3 className="card-title">{editingId ? 'Edit food' : 'Add food'}</h3>
                                        {editingId && (
                                            <button
                                                type="button"
                                                className="book-action-btn"
                                                style={{ marginLeft: 'auto' }}
                                                onClick={resetDraft}
                                                aria-label="Cancel edit"
                                                data-tip="Cancel edit"
                                            >
                                                <X size={14} />
                                            </button>
                                        )}
                                    </div>
                                    <div className="card-body">
                                        <div className="grid grid-cols-2 nutrition-fields-grid">
                                            <div className="nutrition-food-search" ref={searchRef}>
                                                <div className="scored-input-wrap">
                                                    <input
                                                        className="scored-input"
                                                        value={draft.name}
                                                        onChange={event => {
                                                            setDraft({ ...draft, name: event.target.value });
                                                            setSelectedFoodId(null);
                                                            setSearchFocused(true);
                                                        }}
                                                        onFocus={() => setSearchFocused(true)}
                                                        onKeyDown={event => {
                                                            if (event.key === 'Escape') {
                                                                setSearchFocused(false);
                                                                return;
                                                            }
                                                            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                                                            if (matchingFoods.length === 1) {
                                                                event.preventDefault();
                                                                applySavedFood(matchingFoods[0]);
                                                            }
                                                        }}
                                                        placeholder=" "
                                                        autoComplete="off"
                                                        aria-label="Food — search saved foods"
                                                    />
                                                    <label className="scored-input-label">
                                                        Food
                                                        {matchingFoods.length === 1 && (
                                                            <span className="scored-input-goal-inline">Enter to fill</span>
                                                        )}
                                                    </label>
                                                    <div className="nutrition-qty-btns">
                                                        <button
                                                            type="button"
                                                            className="domain-icon-btn"
                                                            onClick={startBarcodeScan}
                                                            title="Scan barcode"
                                                        >
                                                            <Camera size={14} />
                                                        </button>
                                                        <input
                                                            type="file"
                                                            ref={fileInputRef}
                                                            onChange={handleFileUpload}
                                                            accept="image/*"
                                                            style={{ display: 'none' }}
                                                        />
                                                        <button
                                                            type="button"
                                                            className="domain-icon-btn"
                                                            onClick={() => fileInputRef.current?.click()}
                                                            title="Upload barcode"
                                                        >
                                                            <ClipboardPaste size={14} />
                                                        </button>
                                                    </div>
                                                </div>
                                                {searchFocused && matchingFoods.length > 0 && (
                                                    <div className="nutrition-food-results" role="listbox" aria-label="Saved foods">
                                                        {matchingFoods.slice(0, 8).map(food => (
                                                            <button
                                                                key={food.id}
                                                                type="button"
                                                                role="option"
                                                                aria-selected={false}
                                                                className="nutrition-food-result"
                                                                onClick={() => applySavedFood(food)}
                                                            >
                                                                <span className="nutrition-food-result-name">
                                                                    {food.is_favorite && <span aria-label="Favourite">★</span>} {food.name}
                                                                </span>
                                                                <span className="nutrition-food-result-meta">
                                                                    {fmt(Number(food.serving_amount), 2)} {food.serving_unit} · {fmt(Number(food.calories ?? 0), 2)} kcal
                                                                </span>
                                                            </button>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                            <div className="scored-input-wrap nutrition-qty-control">
                                                <input
                                                    className="scored-input"
                                                    inputMode="decimal"
                                                    value={draft.quantity}
                                                    onChange={event => handleQuantityChange(event.target.value)}
                                                    placeholder=" "
                                                    aria-label="Quantity"
                                                />
                                                <label className="scored-input-label">Quantity</label>
                                                <div className="nutrition-qty-btns">
                                                    <button
                                                        type="button"
                                                        className="domain-icon-btn nutrition-qty-btn"
                                                        onClick={() => void stepQuantity(-1)}
                                                        disabled={busy || (num(draft.quantity) ?? 1) - quantityStep <= 0}
                                                        data-tip={selectedFoodId ? 'Decrease quantity & scale values' : 'Decrease quantity (values stay as entered)'}
                                                        aria-label="Decrease quantity"
                                                    >
                                                        <Minus size={13} />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="domain-icon-btn nutrition-qty-btn"
                                                        onClick={() => void stepQuantity(1)}
                                                        disabled={busy}
                                                        data-tip={selectedFoodId ? 'Increase quantity & scale values' : 'Increase quantity (values stay as entered)'}
                                                        aria-label="Increase quantity"
                                                    >
                                                        <Plus size={13} />
                                                    </button>
                                                </div>
                                            </div>
                                            <div className="scored-input-wrap">
                                                <select
                                                    id="nutrition-meal"
                                                    className="scored-input"
                                                    value={draft.meal}
                                                    onChange={event => setDraft({ ...draft, meal: event.target.value as FoodMeal })}
                                                >
                                                    {MEALS.map(meal => <option key={meal.id} value={meal.id}>{meal.label}</option>)}
                                                </select>
                                                <label className="scored-input-label" htmlFor="nutrition-meal">Meal</label>
                                            </div>
                                            <div className="scored-input-wrap">
                                                <input
                                                    className="scored-input"
                                                    value={draft.unit}
                                                    onChange={event => setDraft({ ...draft, unit: event.target.value })}
                                                    placeholder=" "
                                                />
                                                <label className="scored-input-label">Unit</label>
                                            </div>

                                            <div className="scored-input-wrap">
                                                <input
                                                    className="scored-input"
                                                    inputMode="decimal"
                                                    value={draft.hydration_ml}
                                                    onChange={event => updateDecimal('hydration_ml', event.target.value)}
                                                    placeholder=" "
                                                />
                                                <label className="scored-input-label">Hydration (ml)</label>
                                            </div>
                                            {nutrientWrap('calories')}
                                            {nutrientWrap('protein')}
                                            {nutrientWrap('carbs')}
                                            {nutrientWrap('fat')}
                                            {nutrientWrap('fiber')}
                                            {nutrientWrap('sugar')}
                                            {nutrientWrap('sodium')}
                                        </div>

                                        {selectedFoodId && (
                                            <div className="nutrition-selected-food">
                                                <span>Saved food template</span>
                                                <button
                                                    type="button"
                                                    className="nutrition-text-btn"
                                                    onClick={() => {
                                                        setSelectedFoodId(null);
                                                        setSearchFocused(true);
                                                    }}
                                                >
                                                    Change
                                                </button>
                                            </div>
                                        )}

                                        <div className="domain-actions">
                                            <button
                                                type="button"
                                                className="btn-secondary"
                                                onClick={toggleLock}
                                                disabled={!isLocked && (num(draft.quantity) == null || num(draft.quantity)! <= 0)}
                                                data-tip={isLocked
                                                    ? 'Stop scaling values with quantity'
                                                    : 'Lock these values as the base: quantity changes will scale them'}
                                            >
                                                {isLocked ? 'Unlock' : 'Lock'}
                                            </button>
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
                            </div>
                        </div>

                        <div className="daily-log-form">
                            <div className="daily-log-main">
                                <div className="card puzzle-card nutrition-totals-card">
                                    <div className="card-header">
                                        <h3 className="card-title">Day totals</h3>
                                        <span className="text-sm opacity-70 ml-2">
                                            {entries.length} {entries.length === 1 ? 'entry' : 'entries'}
                                        </span>
                                        <div className="nutrition-kcal">
                                            <span className="nutrition-kcal-value">{Math.round(totals.calories)}</span>
                                            <span className="nutrition-kcal-unit">kcal</span>
                                        </div>
                                    </div>
                                    <div className="card-body">
                                        <div className="nutrition-summary">
                                            <div className="nutrition-macros">
                                                <div className="nutrition-macro">
                                                    <span className="nutrition-macro-label">Calories</span>
                                                    <span className="nutrition-macro-value">{Math.round(totals.calories)} / {Math.round(goals?.nutrition?.calories ?? 0)} kcal</span>
                                                </div>
                                                <div className="nutrition-macro">
                                                    <span className="nutrition-macro-label">Protein</span>
                                                    <span className="nutrition-macro-value">{Math.round(totals.protein)} / {Math.round(goals?.nutrition?.protein ?? 0)} g</span>
                                                </div>
                                                <div className="nutrition-macro">
                                                    <span className="nutrition-macro-label">Carbs</span>
                                                    <span className="nutrition-macro-value">{Math.round(totals.carbs)} / {Math.round(goals?.nutrition?.carbs ?? 0)} g</span>
                                                </div>
                                                <div className="nutrition-macro">
                                                    <span className="nutrition-macro-label">Fat</span>
                                                    <span className="nutrition-macro-value">{Math.round(totals.fat)} / {Math.round(goals?.nutrition?.fat ?? 0)} g</span>
                                                </div>
                                                <div className="nutrition-macro">
                                                    <span className="nutrition-macro-label">Fibre</span>
                                                    <span className="nutrition-macro-value">{valueOf(metrics, 'fiber') == null ? '—' : `${Math.round(valueOf(metrics, 'fiber')!)} g`}</span>
                                                </div>
                                                <div className="nutrition-macro">
                                                    <span className="nutrition-macro-label">Sugar</span>
                                                    <span className="nutrition-macro-value">{valueOf(metrics, 'sugar') == null ? '—' : `${Math.round(valueOf(metrics, 'sugar')!)} g`}</span>
                                                </div>
                                                <div className="nutrition-macro">
                                                    <span className="nutrition-macro-label">Sodium</span>
                                                    <span className="nutrition-macro-value">{valueOf(metrics, 'sodium') == null ? '—' : `${fmt(valueOf(metrics, 'sodium')!)} mg`}</span>
                                                </div>
                                                <div className="nutrition-macro">
                                                    <span className="nutrition-macro-label">Hydration</span>
                                                    <span className="nutrition-macro-value">{Math.round(totals.hydration)} / {Math.round(goals?.nutrition?.water ?? 0)} ml</span>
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
                                                        <span className="text-sm opacity-70 ml-2">{meal.id === 'water'
                                                            ? `${Math.round(mealTotals.hydration)} ml`
                                                            : `${Math.round(mealTotals.calories)} kcal${mealTotals.hydration > 0 ? ` · ${Math.round(mealTotals.hydration)} ml` : ''}`}</span>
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
                                                                            data-tip="Edit quantity and values"
                                                                        >
                                                                            <span className="nutrition-entry-name">{entry.name}</span>
                                                                            <span className="nutrition-entry-meta">
                                                                                {entry.meal === 'water'
                                                                                    ? `${Math.round(hydrationForEntry(entry))} ml${entry.calories != null ? ` · ${Math.round(entry.calories)} kcal` : ''}`
                                                                                    : `${entry.quantity !== 1 ? `${entry.quantity}${entry.unit ? ` ${entry.unit}` : ''} · ` : ''}${Math.round(entry.calories ?? 0)} kcal · P ${Math.round(entry.protein ?? 0)} · C ${Math.round(entry.carbs ?? 0)} · F ${Math.round(entry.fat ?? 0)}${hydrationForEntry(entry) > 0 ? ` · ${Math.round(hydrationForEntry(entry))} ml fluid` : ''}`}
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
                                                        <span className="text-sm opacity-70 ml-2">{meal.id === 'water'
                                                            ? `${Math.round(mealTotals.hydration)} ml`
                                                            : `${Math.round(mealTotals.calories)} kcal${mealTotals.hydration > 0 ? ` · ${Math.round(mealTotals.hydration)} ml` : ''}`}</span>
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
                                                                            data-tip="Edit quantity and values"
                                                                        >
                                                                            <span className="nutrition-entry-name">{entry.name}</span>
                                                                            <span className="nutrition-entry-meta">
                                                                                {entry.meal === 'water'
                                                                                    ? `${Math.round(hydrationForEntry(entry))} ml${entry.calories != null ? ` · ${Math.round(entry.calories)} kcal` : ''}`
                                                                                    : `${entry.quantity !== 1 ? `${entry.quantity}${entry.unit ? ` ${entry.unit}` : ''} · ` : ''}${Math.round(entry.calories ?? 0)} kcal · P ${Math.round(entry.protein ?? 0)} · C ${Math.round(entry.carbs ?? 0)} · F ${Math.round(entry.fat ?? 0)}${hydrationForEntry(entry) > 0 ? ` · ${Math.round(hydrationForEntry(entry))} ml fluid` : ''}`}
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
                        </div>
                    </div>
                </div>
            </div>

            <ConfirmModal
                open={pasteOpen}
                title="Paste a day"
                confirmLabel="Add to day"
                cancelLabel="Cancel"
                busy={busy}
                onConfirm={() => { void applyPaste(); }}
                onCancel={closePasteModal}
                content={(
                    <div className="nutrition-paste-modal">
                        <div className="nutrition-paste-example">
                            <span className="nutrition-paste-example-title">How to write it</span>
                            <div className="nutrition-paste-example-rows">
                                <code>Breakfast</code>
                                <span>meal heading (optional)</span>
                                <code>Oats 80 g | 300 kcal | 12p | 55c | 6f</code>
                                <span>one food per line: name, amount, macros</span>
                                <code>Water 250 ml</code>
                                <span>drinks hydrate automatically</span>
                                <code>2000 kcal 150p 200c 70f</code>
                                <span>whole-day totals instead of individual foods</span>
                            </div>
                            <p className="nutrition-paste-example-note">
                                Optional: <code>fiber 6g</code> • <code>sugar: 12g</code> • <code>sodium 400mg</code>
                            </p>
                        </div>
                        <textarea
                            className="form-control nutrition-paste"
                            value={pasteText}
                            onChange={event => {
                                setPasteText(event.target.value);
                                setPasteError(null);
                            }}
                            onKeyDown={event => {
                                if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
                                event.preventDefault();
                                void applyPaste();
                            }}
                            disabled={busy}
                            aria-label="Paste a day"
                            placeholder="Paste foods or day totals here."
                            autoFocus
                        />
                        {pasteError && <p className="domain-error">{pasteError}</p>}
                    </div>
                )}
            />

            {scannerOpen && (
                <div className="scanner-modal-overlay" style={{
                    position: 'fixed',
                    top: 0,
                    left: 0,
                    right: 0,
                    bottom: 0,
                    background: 'rgba(0,0,0,0.85)',
                    zIndex: 9999,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '20px'
                }}>
                    <div style={{ position: 'relative', width: '100%', maxWidth: '400px', background: '#111', borderRadius: '12px', overflow: 'hidden', boxShadow: '0 8px 32px rgba(0,0,0,0.5)' }}>
                        <video
                            ref={videoRef}
                            playsInline
                            muted
                            style={{ width: '100%', height: '300px', objectFit: 'cover', display: 'block' }}
                        />
                        <div style={{ padding: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#1e1e1e', color: '#fff' }}>
                            <span style={{ fontSize: '14px' }}>Point camera at barcode (UPC / EAN / QR)</span>
                            <button
                                type="button"
                                className="domain-btn domain-btn-secondary"
                                onClick={stopBarcodeScan}
                            >
                                Cancel
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
};

export default NutritionPage;
