import { supabase, getCurrentUserId } from './supabaseClient';

/**
 * Medications, supplements and pain.
 *
 * The schedule is a row rather than a JSON blob so a dose has an identity to log
 * against. "Missed" is derived, never stored: a scheduled dose in the past with
 * no log is missed by definition, and writing that as a row would mean creating
 * a future that has not happened and rewriting it as time passes.
 */

export type MedicationKind = 'medication' | 'supplement';
export type DoseStatus = 'taken' | 'skipped';
export type PainDepth = 'superficial' | 'moderate' | 'deep';

export interface Medication {
    id?: string;
    user_id?: string;
    kind: MedicationKind;
    name: string;
    dose_amount?: number | null;
    dose_unit?: string | null;
    form?: string | null;
    start_on?: string | null;
    end_on?: string | null;
    is_active: boolean;
    notes?: string | null;
    created_at?: string;
    updated_at?: string;
}

export interface MedicationSchedule {
    id?: string;
    user_id?: string;
    medication_id: string;
    time_of_day: string;
    days_of_week: number[];
    starts_on?: string | null;
    ends_on?: string | null;
    created_at?: string;
}

export interface MedicationLog {
    id?: string;
    user_id?: string;
    medication_id: string;
    schedule_id?: string | null;
    scheduled_for?: string | null;
    taken_at?: string | null;
    status: DoseStatus;
    dose_amount?: number | null;
    dose_unit?: string | null;
    note?: string | null;
    created_at?: string;
    updated_at?: string;
}

export interface PainRegionIntensity {
    label: string;
    intensity: number;
}

export interface PainEntry {
    id?: string;
    user_id?: string;
    pain_date: string;
    pain_time?: string | null;
    intensity: number;
    depth?: PainDepth | null;
    regions: string[];
    region_intensities?: PainRegionIntensity[] | null;
    types: string[];
    duration_minutes?: number | null;
    triggers: string[];
    description?: string | null;
    body_map?: Record<string, unknown> | null;
    created_at?: string;
    updated_at?: string;
}

export const PAIN_TYPES = [
    'muscular', 'joint', 'nerve', 'headache', 'visceral',
    'inflammatory', 'bone', 'skin', 'other',
] as const;

const read = async <T>(table: string, order?: { column: string; ascending?: boolean }): Promise<T[]> => {
    const userId = await getCurrentUserId();
    if (!userId) return [];
    let query = supabase.from(table).select('*').eq('user_id', userId);
    if (order) query = query.order(order.column, { ascending: order.ascending ?? true });
    const { data, error } = await query;
    if (error) {
        console.error(`Error fetching ${table}:`, error.message);
        return [];
    }
    return (data ?? []) as T[];
};

export const getMedications = () => read<Medication>('medications', { column: 'name' });
export const getMedicationSchedules = () => read<MedicationSchedule>('medication_schedules', { column: 'time_of_day' });
export const getMedicationLogs = () => read<MedicationLog>('medication_logs', { column: 'scheduled_for', ascending: false });
export const getPainEntries = () => read<PainEntry>('pain_entries', { column: 'pain_date', ascending: false });

const save = async <T extends { id?: string }>(table: string, row: Record<string, unknown>, id?: string): Promise<T> => {
    const userId = await getCurrentUserId();
    if (!userId) throw new Error('No user found');
    const payload = { ...row, user_id: userId, updated_at: new Date().toISOString() };
    const query = id
        ? supabase.from(table).update(payload).eq('id', id).eq('user_id', userId)
        : supabase.from(table).insert(payload);
    const { data, error } = await query.select().single();
    if (error) {
        console.error(`Error saving ${table}:`, error.message);
        throw error;
    }
    return data as T;
};

const remove = async (table: string, id: string): Promise<void> => {
    const userId = await getCurrentUserId();
    if (!userId) throw new Error('No user found');
    const { error } = await supabase.from(table).delete().eq('id', id).eq('user_id', userId);
    if (error) {
        console.error(`Error deleting from ${table}:`, error.message);
        throw error;
    }
};

export const saveMedication = (row: Medication) =>
    save<Medication>('medications', row as unknown as Record<string, unknown>, row.id);
export const deleteMedication = (id: string) => remove('medications', id);

export const saveMedicationSchedule = (row: MedicationSchedule) =>
    save<MedicationSchedule>('medication_schedules', row as unknown as Record<string, unknown>, row.id);
export const deleteMedicationSchedule = (id: string) => remove('medication_schedules', id);

export const saveMedicationLog = (row: MedicationLog) =>
    save<MedicationLog>('medication_logs', row as unknown as Record<string, unknown>, row.id);
export const deleteMedicationLog = (id: string) => remove('medication_logs', id);

export const savePainEntry = (row: PainEntry) =>
    save<PainEntry>('pain_entries', row as unknown as Record<string, unknown>, row.id);
export const deletePainEntry = (id: string) => remove('pain_entries', id);

/**
 * Mark a scheduled dose, idempotently.
 *
 * The unique index on (user_id, schedule_id, scheduled_for) means the upsert
 * updates one row per dose rather than stacking a second "taken" record for the
 * same morning. Ad-hoc doses carry no schedule id and are inserted plainly.
 */
export const markDose = async (input: {
    medicationId: string;
    scheduleId?: string | null;
    scheduledFor?: string | null;
    takenAt?: string | null;
    status: DoseStatus;
    doseAmount?: number | null;
    doseUnit?: string | null;
    note?: string | null;
}): Promise<MedicationLog> => {
    const userId = await getCurrentUserId();
    if (!userId) throw new Error('No user found');

    const row = {
        user_id: userId,
        medication_id: input.medicationId,
        schedule_id: input.scheduleId ?? null,
        scheduled_for: input.scheduledFor ?? null,
        taken_at: input.takenAt ?? new Date().toISOString(),
        status: input.status,
        dose_amount: input.doseAmount ?? null,
        dose_unit: input.doseUnit ?? null,
        note: input.note ?? null,
        updated_at: new Date().toISOString(),
    };

    const onConflict = input.scheduleId && input.scheduledFor
        ? { onConflict: 'user_id,schedule_id,scheduled_for' }
        : undefined;

    const { data, error } = await supabase
        .from('medication_logs')
        .upsert(row, onConflict)
        .select()
        .single();
    if (error) {
        console.error('Error marking dose:', error.message);
        throw error;
    }
    return data as MedicationLog;
};
