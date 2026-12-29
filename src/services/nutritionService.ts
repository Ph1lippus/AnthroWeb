import { supabase, getCurrentUserId } from './supabaseClient';
import { hydrationForEntry } from '../utils/nutritionHydration';

/**
 * The user's own food log. No built-in database: a food is a row the user writes
 * once and reuses, and an entry is a snapshot of what was actually eaten.
 *
 * The snapshot is the important part. Joining an entry to a food's macros at
 * read time would mean editing a saved food silently rewrites history, and the
 * whole point of a log is that yesterday's numbers stay yesterday's numbers.
 */

export type FoodMeal = 'breakfast' | 'lunch' | 'dinner' | 'snack' | 'water';
export type FoodEntrySource = 'manual' | 'saved' | 'paste';

export interface Food {
    id?: string;
    user_id?: string;
    name: string;
    brand?: string | null;
    serving_amount: number;
    serving_unit: string;
    calories?: number | null;
    protein?: number | null;
    carbs?: number | null;
    fat?: number | null;
    fiber?: number | null;
    sugar?: number | null;
    sodium?: number | null;
    /** Fluid contribution per serving in ml; null = derive from serving_amount + serving_unit. */
    hydration_ml?: number | null;
    is_favorite: boolean;
    notes?: string | null;
    created_at?: string;
    updated_at?: string;
}

export interface FoodEntry {
    id?: string;
    user_id?: string;
    log_date: string;
    meal: FoodMeal;
    food_id?: string | null;
    name: string;
    quantity: number;
    unit?: string | null;
    calories?: number | null;
    protein?: number | null;
    carbs?: number | null;
    fat?: number | null;
    fiber?: number | null;
    sugar?: number | null;
    sodium?: number | null;
    /** Fluid contribution in ml; null = derive from quantity + unit, 0 = excluded. */
    hydration_ml?: number | null;
    source: FoodEntrySource;
    raw_text?: string | null;
    sort_order: number;
    created_at?: string;
    updated_at?: string;
}

export interface NutritionTotals {
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
    fiber: number;
    sugar: number;
    sodium: number;
    /** Fluid intake in ml, including water and any drink logged with a volume. */
    hydration: number;
}

const EMPTY: NutritionTotals = {
    calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0, hydration: 0,
};

export const emptyTotals = (): NutritionTotals => ({ ...EMPTY });

export const getFoods = async (): Promise<Food[]> => {
    const userId = await getCurrentUserId();
    if (!userId) return [];
    const { data, error } = await supabase
        .from('foods')
        .select('*')
        .eq('user_id', userId)
        .order('is_favorite', { ascending: false })
        .order('name');
    if (error) {
        console.error('Error fetching foods:', error.message);
        return [];
    }
    return (data ?? []) as Food[];
};

export const getFoodEntries = async (date: string): Promise<FoodEntry[]> => {
    const userId = await getCurrentUserId();
    if (!userId) return [];
    const { data, error } = await supabase
        .from('food_entries')
        .select('*')
        .eq('user_id', userId)
        .eq('log_date', date)
        .order('meal')
        .order('sort_order');
    if (error) {
        console.error('Error fetching food entries:', error.message);
        return [];
    }
    return (data ?? []) as FoodEntry[];
};

export const startBarcodeScan = async (onResult: (barcode: string) => void) => {
    // Attempting to use the built-in BarcodeDetector API if available, 
    // otherwise fallback to a generic file input for image analysis
    if ('BarcodeDetector' in window) {
        try {
            // @ts-ignore
            const barcodeDetector = new BarcodeDetector();
            // This is just a conceptual implementation for modern browsers.
            // For a production app, you might need a more robust approach.
            alert('BarcodeDetector API is available, but implementation needs more context.');
        } catch (e) {
            console.error('BarcodeDetector error:', e);
        }
    } else {
        alert('BarcodeDetector API not supported in this browser.');
    }
};

/**
 * Keep sparse rows sparse: an insert omits null/undefined optional columns so
 * the database default (NULL) applies instead of storing explicit null keys.
 * An update keeps nulls so clearing a field really clears it.
 */
const cleanPayload = <T extends Record<string, unknown>>(
    row: T,
    dropNulls: boolean,
): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
        if (value === undefined) continue;
        if (dropNulls && value === null) continue;
        out[key] = value;
    }
    return out;
};

const num = (value: number | null | undefined): number => Number(value) || 0;

export const saveFood = async (food: Food): Promise<Food> => {
    const userId = await getCurrentUserId();
    if (!userId) throw new Error('No user found');
    const row = cleanPayload({ ...food, user_id: userId, updated_at: new Date().toISOString() }, !food.id);
    const query = food.id
        ? supabase.from('foods').update(row).eq('id', food.id).eq('user_id', userId)
        : supabase.from('foods').insert(row);
    const { data, error } = await query.select().single();
    if (error) {
        console.error('Error saving food:', error.message);
        throw error;
    }
    return data as Food;
};

export const deleteFood = async (id: string): Promise<void> => {
    const userId = await getCurrentUserId();
    if (!userId) throw new Error('No user found');
    const { error } = await supabase.from('foods').delete().eq('id', id).eq('user_id', userId);
    if (error) throw error;
};

export const saveFoodEntry = async (entry: FoodEntry): Promise<FoodEntry> => {
    const userId = await getCurrentUserId();
    if (!userId) throw new Error('No user found');
    const row = cleanPayload({ ...entry, user_id: userId, updated_at: new Date().toISOString() }, !entry.id);
    const query = entry.id
        ? supabase.from('food_entries').update(row).eq('id', entry.id).eq('user_id', userId)
        : supabase.from('food_entries').insert(row);
    const { data, error } = await query.select().single();
    if (error) {
        console.error('Error saving food entry:', error.message);
        throw error;
    }
    return data as FoodEntry;
};

export const saveFoodEntries = async (entries: FoodEntry[]): Promise<FoodEntry[]> => {
    const userId = await getCurrentUserId();
    if (!userId) throw new Error('No user found');
    if (entries.length === 0) return [];
    const rows = entries.map(entry =>
        cleanPayload({ ...entry, user_id: userId, updated_at: new Date().toISOString() }, true),
    );
    const { data, error } = await supabase.from('food_entries').insert(rows).select();
    if (error) {
        console.error('Error saving food entries:', error.message);
        throw error;
    }
    return (data ?? []) as FoodEntry[];
};

export const deleteFoodEntry = async (id: string): Promise<void> => {
    const userId = await getCurrentUserId();
    if (!userId) throw new Error('No user found');
    const { error } = await supabase.from('food_entries').delete().eq('id', id).eq('user_id', userId);
    if (error) throw error;
};


export const fetchFoodByBarcode = async (barcode: string): Promise<Food | null> => {
    try {
        const response = await fetch(`https://world.openfoodfacts.org/api/v0/product/${barcode}.json`);
        const data = await response.json();

        if (data.status !== 1) {
            console.warn(`Barcode ${barcode} not found.`);
            return null;
        }

        const product = data.product;
        const nutrients = product.nutriments;

        const food: Food = {
            name: product.product_name || 'Unknown Food',
            brand: product.brands,
            serving_amount: 100,
            serving_unit: 'g',
            calories: nutrients?.['energy-kcal_100g'] || 0,
            protein: nutrients?.['proteins_100g'] || 0,
            carbs: nutrients?.['carbohydrates_100g'] || 0,
            fat: nutrients?.['fat_100g'] || 0,
            fiber: nutrients?.['fiber_100g'] || 0,
            sugar: nutrients?.['sugars_100g'] || 0,
            sodium: nutrients?.['sodium_100g'] || 0,
            is_favorite: false,
        };

        return food;
    } catch (error) {
        console.error('Error fetching food by barcode:', error);
        return null;
    }
};


export const totalsFor = (entries: FoodEntry[]): NutritionTotals => {
    const totals = emptyTotals();
    for (const entry of entries) {
        totals.calories += num(entry.calories);
        totals.protein += num(entry.protein);
        totals.carbs += num(entry.carbs);
        totals.fat += num(entry.fat);
        totals.fiber += num(entry.fiber);
        totals.sugar += num(entry.sugar);
        totals.sodium += num(entry.sodium);
        totals.hydration += hydrationForEntry(entry);
    }
    return totals;
};

export const totalsByMeal = (
    entries: FoodEntry[],
): Record<FoodMeal, NutritionTotals> => ({
    breakfast: totalsFor(entries.filter(entry => entry.meal === 'breakfast')),
    lunch: totalsFor(entries.filter(entry => entry.meal === 'lunch')),
    dinner: totalsFor(entries.filter(entry => entry.meal === 'dinner')),
    snack: totalsFor(entries.filter(entry => entry.meal === 'snack')),
    water: totalsFor(entries.filter(entry => entry.meal === 'water')),
});

/**
 * Write a day's food totals onto the daily log.
 *
 * `nutrition_source` records which writer won. With no entries the totals are
 * cleared only when the food log was the last writer, so a day that was entered
 * by hand before the log existed keeps its numbers.
 */
export const syncDailyLogFromFood = async (date: string): Promise<void> => {
    const userId = await getCurrentUserId();
    if (!userId) return;
    const entries = await getFoodEntries(date);
    const totals = totalsFor(entries);
    const waterMl = Math.round(totals.hydration);
    const { data: existing } = await supabase
        .from('daily_logs')
        .select('nutrition_source, water')
        .eq('user_id', userId)
        .eq('log_date', date)
        .maybeSingle();
    const ownedByFoodLog = (existing as { nutrition_source?: string | null } | null)?.nutrition_source === 'food_log';

    if (entries.length === 0) {
        const { error } = await supabase
            .from('daily_logs')
            .update({
                calories: null, protein: null, carbs: null, fat: null, water: null,
                nutrition_source: 'manual',
                updated_at: new Date().toISOString(),
            })
            .eq('user_id', userId)
            .eq('log_date', date)
            .eq('nutrition_source', 'food_log');
        if (error) console.error('Could not clear the daily log nutrition:', error.message);
        return;
    }

    const payload: Record<string, unknown> = {
        user_id: userId,
        log_date: date,
        calories: Math.round(totals.calories),
        protein: Math.round(totals.protein),
        carbs: Math.round(totals.carbs),
        fat: Math.round(totals.fat),
        nutrition_source: 'food_log',
        updated_at: new Date().toISOString(),
    };
    // Only write water when the food log contributes fluid (water entries,
    // milk, juice, ...), or when clearing a value this log previously owned.
    // Manual Daily Log water is never wiped by food-only logging.
    if (waterMl > 0) payload.water = waterMl;
    else if (ownedByFoodLog && existing?.water != null) payload.water = null;

    const { error } = await supabase.from('daily_logs').upsert(payload, { onConflict: 'user_id,log_date' });

    if (error) console.error('Could not sync the daily log nutrition:', error.message);
};
