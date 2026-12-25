import { supabase, getCurrentUserId } from './supabaseClient';
import {
    BACKUP_FORMAT_VERSION, IMPORT_REFS, TABLES, TABLES_BY_NAME, dbNaturalKey, denormalizedFieldsFor, hasUserId,
} from './backupSchema';
import type { ExportRefs } from './backupSchema';

/**
 * Restore a JSON backup written by `exportAllData`.
 *
 * The file is parsed and validated entirely in the browser; only allowlisted
 * table/column names reach Supabase, always scoped to the signed-in user. By
 * default existing records are left alone ("skip"), so an import can never
 * destroy data already in the account.
 */

type Row = Record<string, unknown>;

export interface BackupFile {
    _meta?: { version?: number; exportedAt?: string; rangeDays?: number | null; failedTables?: string[] };
    profile?: Row;
    [table: string]: unknown;
}

export interface BackupPreview {
    version: number;
    exportedAt: string | null;
    counts: Array<{ table: string; rows: number }>;
    totalRows: number;
    warnings: string[];
}

export interface ImportResult {
    inserted: number;
    updated: number;
    skipped: number;
    errors: string[];
}

const SKIP_TABLES = new Set(TABLES.filter(t => t.skip).map(t => t.table));
const REF_COLUMNS: Record<Exclude<keyof ExportRefs, 'schedule'>, { table: string; name: string }> = {
    account: { table: 'finance_accounts', name: 'name' },
    category: { table: 'finance_categories', name: 'name' },
    medication: { table: 'medications', name: 'name' },
    food: { table: 'foods', name: 'name' },
    habit: { table: 'habits', name: 'name' },
};

/** Child table foreign keys that reference an exported parent UUID. */
const PARENT_ID_LINKS: Record<string, { column: string; parent: string }> = {
    daily_habit_logs: { column: 'habit_id', parent: 'habits' },
    custom_measurement_logs: { column: 'measurement_id', parent: 'custom_measurements' },
    workout_exercises_log: { column: 'workout_completion_id', parent: 'workout_completion_log' },
};
const TRACKED_PARENT_TABLES = new Set(Object.values(PARENT_ID_LINKS).map(link => link.parent));

/** Reference tables first, then parents before children, then daily logs last. */
const IMPORT_ORDER = [
    'habits', 'foods', 'finance_accounts', 'finance_categories', 'medications',
    'medication_schedules', 'custom_measurements', 'goals', 'academic_grades',
    'academic_assessments', 'abstinence_goals', 'abstinence_history',
    'investment_holdings', 'investment_prices', 'finance_budgets', 'finance_recurring',
    'finance_transactions', 'workout_completion_log', 'workout_exercises_log',
    'study_sessions', 'study_history', 'body_measurements', 'daily_habit_logs',
    'custom_measurement_logs', 'medication_logs', 'pain_entries', 'food_entries',
    'daily_logs',
];

const norm = (value: unknown): string => String(value ?? '').trim().toLowerCase();

const allowedFields = (table: string): Set<string> => {
    const cfg = TABLES_BY_NAME.get(table);
    const fields = new Set([...(cfg?.columns ?? []), ...denormalizedFieldsFor(table)]);
    if (['habits', 'custom_measurements', 'workout_completion_log'].includes(table)) fields.add('id');
    fields.add('wellbeing_readings');
    return fields;
};

export const parseBackup = (text: string): BackupFile => {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new Error('That file is not valid JSON.');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('A backup must be a JSON object.');
    }
    const file = parsed as BackupFile;
    const version = file._meta?.version;
    if (version != null && (typeof version !== 'number' || version > BACKUP_FORMAT_VERSION)) {
        throw new Error(`This backup was written by a newer version (format ${String(version)}).`);
    }
    const tableKeys = Object.keys(file).filter(key => !key.startsWith('_') && key !== 'profile');
    if (tableKeys.length === 0) {
        throw new Error('That file has no tables to import.');
    }
    for (const table of tableKeys) {
        if (SKIP_TABLES.has(table) || !TABLES_BY_NAME.has(table)) continue;
        if (!Array.isArray(file[table])) {
            throw new Error(`Table "${table}" must be an array of rows.`);
        }
    }
    return file;
};

export const previewBackup = (file: BackupFile): BackupPreview => {
    const warnings: string[] = [];
    const counts: Array<{ table: string; rows: number }> = [];
    let totalRows = 0;
    for (const [key, value] of Object.entries(file)) {
        if (key.startsWith('_') || key === 'profile') continue;
        if (SKIP_TABLES.has(key) || !TABLES_BY_NAME.has(key)) {
            warnings.push(`Ignored "${key}" (not an importable table).`);
            continue;
        }
        const rows = value as Row[];
        if (rows.length > 0) {
            counts.push({ table: key, rows: rows.length });
            totalRows += rows.length;
        }
    }
    if (file._meta?.failedTables?.length) {
        warnings.push('This export had failed tables; those records are not in the file.');
    }
    if (file._meta?.rangeDays != null) {
        warnings.push(`Export covered the last ${file._meta.rangeDays} days of date-based records.`);
    }
    return {
        version: file._meta?.version ?? 1,
        exportedAt: file._meta?.exportedAt ?? null,
        counts,
        totalRows,
        warnings,
    };
};

const keyFor = (row: Row, fields: string[]): string | null => {
    if (fields.length === 0) return null;
    const values = fields.map(field => norm(row[field]));
    if (values.every(value => !value)) return null;
    return JSON.stringify(values);
};

const loadRefs = async (userId: string): Promise<Map<keyof ExportRefs, Map<string, string>>> => {
    const medNamesById = new Map<string, string>();
    const entries = await Promise.all(
        (Object.keys(REF_COLUMNS) as Array<Exclude<keyof ExportRefs, 'schedule'>>).map(async key => {
            const { table, name } = REF_COLUMNS[key];
            const { data } = await supabase.from(table).select(`id, ${name}`).eq('user_id', userId);
            const map = new Map<string, string>();
            for (const row of (data ?? []) as unknown as Row[]) {
                const rawName = String(row[name] ?? '').trim();
                const label = norm(rawName);
                if (label && row.id) {
                    const id = String(row.id);
                    map.set(label, id);
                    if (key === 'medication') medNamesById.set(id, rawName);
                }
            }
            return [key, map] as const;
        }),
    );

    const scheduleMap = new Map<string, string>();
    const { data: schedules } = await supabase
        .from('medication_schedules')
        .select('id, medication_id, time_of_day')
        .eq('user_id', userId);
    for (const row of (schedules ?? []) as unknown as Row[]) {
        if (!row.id) continue;
        const medName = medNamesById.get(String(row.medication_id ?? '')) ?? 'Medication';
        const label = norm(`${medName} ${String(row.time_of_day ?? '')}`);
        if (label) scheduleMap.set(label, String(row.id));
    }

    return new Map<keyof ExportRefs, Map<string, string>>([...entries, ['schedule', scheduleMap]]);
};

/**
 * Look up a named reference, creating a minimal row if this is one of the
 * reference tables the app can reconstruct safely from a name.
 */
const resolveRef = async (
    userId: string,
    refs: Map<keyof ExportRefs, Map<string, string>>,
    kind: keyof ExportRefs,
    name: unknown,
    createIfMissing: boolean,
): Promise<string | null> => {
    const label = norm(name);
    if (!label) return null;
    const map = refs.get(kind)!;
    const existing = map.get(label);
    if (existing) return existing;

    if (!createIfMissing || kind === 'schedule') return null;
    const { table } = REF_COLUMNS[kind];
    const seed: Row = { user_id: userId };
    if (kind === 'account') Object.assign(seed, { name: String(name), kind: 'checking', currency: 'EUR', opening_balance: 0, is_archived: false, sort_order: 0 });
    else if (kind === 'category') Object.assign(seed, { name: String(name), kind: 'expense', is_archived: false, sort_order: 0 });
    else if (kind === 'medication') Object.assign(seed, { name: String(name), kind: 'medication', is_active: true });
    else if (kind === 'food') Object.assign(seed, { name: String(name), serving_amount: 100, serving_unit: 'g', is_favorite: false });
    else if (kind === 'habit') Object.assign(seed, { name: String(name), is_active: true });
    else return null;

    const { data, error } = await supabase.from(table).insert(seed).select('id').maybeSingle();
    if (error || !data?.id) return null;
    const id = String(data.id);
    map.set(label, id);
    return id;
};

const sanitizeRow = (table: string, row: Row, userId: string): Row => {
    const allowed = allowedFields(table);
    const out: Row = { user_id: userId };
    for (const [key, value] of Object.entries(row)) {
        if (!allowed.has(key) || value === null || value === undefined) continue;
        if (value === '') continue;
        out[key] = value;
    }
    return out;
};

export const importBackup = async (
    file: BackupFile,
    options: { mode: 'skip' | 'merge' } = { mode: 'skip' },
): Promise<ImportResult> => {
    const userId = await getCurrentUserId();
    if (!userId) throw new Error('You must be signed in to import a backup.');

    const result: ImportResult = { inserted: 0, updated: 0, skipped: 0, errors: [] };
    const refs = await loadRefs(userId);
    const idMaps = new Map<string, Map<string, string>>();

    const ordered = IMPORT_ORDER.filter(table => Array.isArray(file[table]) && (file[table] as Row[]).length > 0);

    for (const table of ordered) {
        const cfg = TABLES_BY_NAME.get(table);
        if (!cfg) continue;
        const rows = (file[table] as Row[]).filter(row => row && typeof row === 'object' && !Array.isArray(row));
        const keyFields = dbNaturalKey(table);
        const refFields = IMPORT_REFS[table] ?? {};
        const parentLink = PARENT_ID_LINKS[table];
        const trackParentIds = TRACKED_PARENT_TABLES.has(table);
        const tableIdMap = trackParentIds ? new Map<string, string>() : null;
        if (tableIdMap) idMaps.set(table, tableIdMap);

        // Read the existing natural keys (and ids) so duplicates are never inserted.
        const selectColumns = Array.from(new Set([...keyFields, 'id'])).join(', ');
        const { data: existingRows, error: existingError } = await supabase
            .from(table)
            .select(selectColumns)
            .eq('user_id', userId);
        if (existingError) {
            result.errors.push(`${table}: ${existingError.message}`);
            continue;
        }
        const existingByKey = new Map<string, string>();
        for (const existing of (existingRows ?? []) as unknown as Row[]) {
            const key = keyFor(existing, keyFields.length ? keyFields : ['id']);
            if (key && existing.id) existingByKey.set(key, String(existing.id));
        }

        const inserts: Array<{ oldId: string | null; row: Row }> = [];
        for (const raw of rows) {
            const row = sanitizeRow(table, raw, userId);

            // Denormalized names become foreign keys again.
            for (const [field, kind] of Object.entries(refFields)) {
                const name = row[field];
                if (name == null) continue;
                delete row[field];
                const canCreate = ['account', 'category', 'medication', 'food', 'habit'].includes(kind);
                const id = await resolveRef(userId, refs, kind as keyof ExportRefs, name, canCreate);
                if (id) row[`${field}_id`] = id;
                else if (kind === 'account' && field === 'account') {
                    result.errors.push(`${table}: account "${String(name)}" could not be resolved.`);
                }
            }
            if (table === 'food_entries' && row.food != null) {
                const foodId = await resolveRef(userId, refs, 'food', row.food, false);
                delete row.food;
                if (foodId) row.food_id = foodId;
            }
            if (parentLink && row[parentLink.column] != null) {
                const mapped = idMaps.get(parentLink.parent)?.get(String(row[parentLink.column]));
                if (mapped) row[parentLink.column] = mapped;
            }

            // Keep an exported UUID only to match existing rows or remap child FKs.
            const oldId = typeof row.id === 'string' && /^[0-9a-f-]{36}$/i.test(row.id) ? row.id : null;
            if (!oldId) delete row.id;

            const key = keyFor(row, keyFields.length ? keyFields : ['id']);
            const existingId = key ? existingByKey.get(key) : undefined;
            if (existingId) {
                if (oldId && tableIdMap) tableIdMap.set(oldId, existingId);
                if (options.mode === 'skip') {
                    result.skipped += 1;
                    continue;
                }
                const updates = { ...row };
                delete updates.id;
                delete updates.user_id;
                const { error } = await supabase
                    .from(table)
                    .update(updates)
                    .eq('id', existingId)
                    .eq('user_id', userId);
                if (error) result.errors.push(`${table}: ${error.message}`);
                else result.updated += 1;
                continue;
            }
            delete row.id;
            inserts.push({ oldId, row });
        }

        for (let i = 0; i < inserts.length; i += 100) {
            const slice = inserts.slice(i, i + 100);
            const batch = slice.map(item => item.row);
            if (hasUserId(table) === false) continue;
            if (tableIdMap) {
                const { data: created, error } = await supabase.from(table).insert(batch).select('id');
                if (error) {
                    result.errors.push(`${table}: ${error.message}`);
                    result.skipped += batch.length;
                } else {
                    const createdRows = (created ?? []) as unknown as Array<{ id?: string }>;
                    slice.forEach((item, idx) => {
                        const newId = createdRows[idx]?.id;
                        if (item.oldId && newId) tableIdMap.set(item.oldId, String(newId));
                    });
                    result.inserted += batch.length;
                }
            } else {
                const { error } = await supabase.from(table).insert(batch);
                if (error) {
                    result.errors.push(`${table}: ${error.message}`);
                    result.skipped += batch.length;
                } else {
                    result.inserted += batch.length;
                }
            }
        }
    }

    return result;
};

/** Read a user-selected backup file into the parsed shape. */
export const readBackupFile = async (file: File): Promise<BackupFile> =>
    parseBackup(await file.text());
