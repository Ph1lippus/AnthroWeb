/**
 * The shared schema for AnthroWeb's JSON backup format.
 *
 * Both export and import use this single table/column allowlist, so a file the
 * app writes is always a file the app can read back. Anything not listed here --
 * secrets, vault ciphertext, private notes, user ids -- is never written and
 * never accepted on import.
 */

export type ExportRangeDays = 7 | 14 | 30 | 90 | null;

export const BACKUP_FORMAT_VERSION = 2;

export interface ExportRefs {
    account: Map<string, string>;
    category: Map<string, string>;
    medication: Map<string, string>;
    schedule: Map<string, string>;
    food: Map<string, string>;
    habit: Map<string, string>;
}

/** Denormalized backup field -> reference table used to resolve it on import. */
export const IMPORT_REFS: Record<string, Record<string, keyof ExportRefs>> = {
    finance_transactions: { account: 'account', category: 'category', transfer_account: 'account' },
    finance_budgets: { category: 'category' },
    finance_recurring: { account: 'account', category: 'category' },
    investment_holdings: { account: 'account' },
    medication_schedules: { medication: 'medication' },
    medication_logs: { medication: 'medication', schedule: 'schedule' },
};

/** Denormalized reference field names emitted on export and accepted on import. */
export const denormalizedFieldsFor = (table: string): string[] => {
    const fields = Object.keys(IMPORT_REFS[table] ?? {});
    if (table === 'food_entries') fields.push('food');
    return fields;
};

export interface TableExportConfig {
    table: string;
    dateColumn?: string;
    columns?: string[];
    redact?: string[];
    skip?: boolean;
    /** Denormalized JSON field -> reference table it names. */
    refFields?: Record<string, keyof ExportRefs>;
    /** Fields that identify the same record when merging an import. */
    naturalKey?: string[];
    denormalize?: (row: Record<string, unknown>, refs: ExportRefs) => Record<string, unknown>;
}

const nameOf = (map: Map<string, string>, id: unknown): string | undefined =>
    id == null ? undefined : map.get(String(id));

const stripRefs = (row: Record<string, unknown>, ...fields: string[]) => {
    const out = { ...row };
    for (const field of fields) delete out[field];
    return out;
};

/**
 * Reference names, so an export reads as data rather than as a graph of ids.
 * Import reverses this mapping (see `importService.ts`) using the same fields.
 */
export const TABLES: TableExportConfig[] = [
    {
        table: 'daily_logs',
        dateColumn: 'log_date',
        naturalKey: ['log_date'],
        columns: [
            // Mood is one of the factors inside `wellbeing_readings` now. The
            // legacy columns are still mirrored in the database, but exporting
            // them as well would print the same reading twice.
            'log_date', 'wake_time', 'bedtime', 'sleep_duration', 'morning_feel',
            'calories', 'protein', 'carbs', 'fat',
            'water', 'morning_systolic', 'morning_diastolic', 'morning_bpm',
            'evening_systolic', 'evening_diastolic', 'evening_bpm', 'body_temperature',
            'daily_score', 'morning_routine', 'evening_routine', 'fruit_serving',
            'studied', 'journal', 'stretching', 'reading', 'no_sleep', 'gym',
            'cardio', 'mobility', 'steps', 'phone_usage',
            'cheat_day', 'project_work_done',
            'wellbeing_readings',
            'nutrition_source',
        ],
    },
    { table: 'goals', naturalKey: ['domain', 'title'], columns: ['domain', 'title', 'metric', 'start_value', 'target_value', 'start_date', 'target_date', 'status', 'metadata', 'notes'] },
    { table: 'daily_habit_logs', dateColumn: 'log_date', naturalKey: ['log_date', 'habit_id'], columns: ['log_date', 'habit_id', 'completed'] },
    { table: 'habits', naturalKey: ['id'], columns: ['id', 'name', 'description', 'is_active'] },
    {
        table: 'body_measurements',
        dateColumn: 'measure_date',
        naturalKey: ['measure_date'],
        columns: [
            'measure_date', 'weight', 'body_fat', 'body_fat_method', 'waist', 'hips',
            'neck', 'shoulders', 'chest', 'bicep_left_flexed', 'thigh_left',
            'calf_left', 'waist_hip_ratio', 'ffmi', 'bmr',
        ],
    },
    {
        table: 'workout_completion_log',
        dateColumn: 'workout_date',
        naturalKey: ['id'],
        columns: [
            'id', 'workout_date', 'name', 'completed', 'intensity', 'duration_minutes',
            'distance_km', 'calories', 'avg_hr', 'max_hr', 'machine', 'start_time',
            'body_weight', 'notes',
        ],
    },
    {
        table: 'workout_exercises_log',
        naturalKey: ['workout_completion_id', 'exercise_name', 'position'],
        columns: [
            'workout_completion_id', 'exercise_name', 'activity_type', 'position', 'reps',
            'weight', 'body_weight', 'sets_detail', 'duration_minutes', 'distance_km',
            'machine_level', 'machine_incline', 'machine_speed', 'hr_max', 'hr_1_min',
            'hr_2_min', 'calories', 'avg_hr', 'avg_watts', 'max_watts', 'cardio_segments',
            'completed', 'planned', 'notes',
        ],
    },
    {
        table: 'study_sessions',
        dateColumn: 'session_date',
        naturalKey: ['session_date', 'started_at'],
        columns: [
            'session_date', 'duration_minutes', 'session_type', 'mode', 'started_at',
            'ended_at', 'planned_minutes', 'break_minutes', 'notes',
        ],
    },
    {
        table: 'study_history',
        dateColumn: 'history_date',
        naturalKey: ['history_date'],
        columns: [
            'history_date', 'total_study_minutes', 'total_break_minutes',
            'session_count', 'average_session_length',
        ],
    },
    { table: 'abstinence_goals', dateColumn: 'start_date', naturalKey: ['name', 'start_date'], columns: ['name', 'start_date', 'end_date', 'target_days', 'notes'] },
    { table: 'abstinence_history', dateColumn: 'start_date', naturalKey: ['name', 'start_date'], columns: ['name', 'start_date', 'end_date', 'duration_days', 'notes'] },
    { table: 'custom_measurement_logs', dateColumn: 'log_date', naturalKey: ['measurement_id', 'log_date'], columns: ['measurement_id', 'log_date', 'value'] },
    { table: 'custom_measurements', naturalKey: ['id'], columns: ['id', 'name', 'unit'] },
    {
        table: 'academic_grades',
        naturalKey: ['course_name'],
        columns: ['course_name', 'grade', 'weight', 'attendance_grade', 'attendance_weight', 'notes'],
    },
    {
        table: 'academic_assessments',
        naturalKey: ['course_name', 'name'],
        columns: ['course_name', 'name', 'grade', 'weight', 'is_completed', 'due_date'],
    },
    // --- Nutrition ---
    {
        table: 'foods',
        naturalKey: ['name'],
        columns: [
            'name', 'brand', 'serving_amount', 'serving_unit', 'calories', 'protein',
            'carbs', 'fat', 'fiber', 'sugar', 'sodium', 'hydration_ml', 'is_favorite', 'notes',
        ],
    },
    {
        table: 'food_entries',
        dateColumn: 'log_date',
        naturalKey: ['log_date', 'meal', 'name', 'sort_order'],
        columns: [
            'log_date', 'meal', 'name', 'quantity', 'unit', 'calories', 'protein',
            'carbs', 'fat', 'fiber', 'sugar', 'sodium', 'hydration_ml', 'source', 'raw_text', 'sort_order',
        ],
        denormalize: (row, refs) => {
            const out = { ...row };
            delete out.food_id;
            const food = nameOf(refs.food, row.food_id);
            if (food) out.food = food;
            return out;
        },
    },
    // --- Money ---
    {
        table: 'finance_accounts',
        naturalKey: ['name'],
        columns: ['name', 'kind', 'currency', 'opening_balance', 'institution', 'is_archived', 'notes'],
    },
    {
        table: 'finance_categories',
        naturalKey: ['name', 'kind'],
        columns: ['name', 'kind', 'color', 'is_archived'],
    },
    {
        table: 'finance_transactions',
        dateColumn: 'occurred_on',
        naturalKey: ['occurred_on', 'amount', 'kind', 'payee', 'account'],
        columns: ['occurred_on', 'amount', 'kind', 'payee', 'note', 'is_cleared'],
        denormalize: (row, refs) => {
            const out = stripRefs(row, 'account_id', 'category_id', 'transfer_account_id', 'recurring_id');
            const account = nameOf(refs.account, row.account_id);
            if (account) out.account = account;
            const category = nameOf(refs.category, row.category_id);
            if (category) out.category = category;
            const transfer = nameOf(refs.account, row.transfer_account_id);
            if (transfer) out.transfer_account = transfer;
            return out;
        },
    },
    {
        table: 'finance_budgets',
        dateColumn: 'period_start',
        naturalKey: ['period', 'period_start', 'category'],
        columns: ['period', 'period_start', 'amount', 'rollover'],
        denormalize: (row, refs) => {
            const out = stripRefs(row, 'category_id');
            const category = nameOf(refs.category, row.category_id);
            if (category) out.category = category;
            return out;
        },
    },
    {
        table: 'finance_recurring',
        dateColumn: 'next_due_on',
        naturalKey: ['name', 'account'],
        columns: ['name', 'amount', 'kind', 'frequency', 'interval_count', 'next_due_on', 'end_on', 'auto_post', 'is_active', 'note'],
        denormalize: (row, refs) => {
            const out = stripRefs(row, 'account_id', 'category_id');
            const account = nameOf(refs.account, row.account_id);
            if (account) out.account = account;
            const category = nameOf(refs.category, row.category_id);
            if (category) out.category = category;
            return out;
        },
    },
    {
        table: 'investment_holdings',
        naturalKey: ['symbol'],
        columns: ['symbol', 'name', 'exchange', 'currency', 'quantity', 'avg_cost', 'price_source', 'manual_price', 'manual_price_on', 'notes', 'is_archived'],
        denormalize: (row, refs) => {
            const out = stripRefs(row, 'account_id');
            const account = nameOf(refs.account, row.account_id);
            if (account) out.account = account;
            return out;
        },
    },
    {
        table: 'investment_prices',
        dateColumn: 'price_date',
        naturalKey: ['symbol', 'price_date'],
        columns: ['symbol', 'price_date', 'close', 'currency', 'source'],
    },
    // --- Health ---
    {
        table: 'medications',
        naturalKey: ['name'],
        columns: ['kind', 'name', 'dose_amount', 'dose_unit', 'form', 'start_on', 'end_on', 'is_active', 'notes'],
    },
    {
        table: 'medication_schedules',
        naturalKey: ['medication', 'time_of_day'],
        columns: ['time_of_day', 'days_of_week', 'starts_on', 'ends_on'],
        denormalize: (row, refs) => {
            const out = stripRefs(row, 'medication_id');
            const medication = nameOf(refs.medication, row.medication_id);
            if (medication) out.medication = medication;
            return out;
        },
    },
    {
        table: 'medication_logs',
        dateColumn: 'scheduled_for',
        naturalKey: ['scheduled_for', 'medication'],
        columns: ['scheduled_for', 'taken_at', 'status', 'dose_amount', 'dose_unit', 'note'],
        denormalize: (row, refs) => {
            const out = stripRefs(row, 'medication_id', 'schedule_id');
            const medication = nameOf(refs.medication, row.medication_id);
            if (medication) out.medication = medication;
            const schedule = nameOf(refs.schedule, row.schedule_id);
            if (schedule) out.schedule = schedule;
            return out;
        },
    },
    {
        table: 'pain_entries',
        dateColumn: 'pain_date',
        naturalKey: ['pain_date', 'pain_time'],
        columns: ['pain_date', 'pain_time', 'intensity', 'depth', 'regions', 'types', 'duration_minutes', 'triggers', 'description'],
    },
    // Never export (or import) secrets or private journal content.
    { table: 'google_calendar_tokens', skip: true },
    { table: 'notes', skip: true },
    { table: 'user_settings', skip: true },
];

export const TABLES_BY_NAME = new Map(TABLES.map(t => [t.table, t]));

export const hasUserId = (table: string): boolean => table !== 'gpa_scale_bands';

/** Map a table's backup natural key to its real database column names. */
export const dbNaturalKey = (table: string): string[] => {
    const cfg = TABLES_BY_NAME.get(table);
    const refs = IMPORT_REFS[table] ?? {};
    return (cfg?.naturalKey ?? []).map(field => (field in refs ? `${field}_id` : field));
};

/** Columns whose database default makes the default value redundant in a backup. */
const DEFAULT_FALSE = [
    'morning_routine', 'evening_routine', 'fruit_serving', 'studied', 'journal',
    'stretching', 'reading', 'no_sleep', 'gym', 'cardio', 'mobility', 'cheat_day',
    'project_work_done', 'is_archived', 'is_favorite', 'completed', 'planned',
    'auto_post', 'rollover', 'is_completed',
] as const;
const DEFAULT_TRUE = ['is_active', 'is_cleared'] as const;
const DEFAULT_FALSE_SET = new Set<string>(DEFAULT_FALSE);
const DEFAULT_TRUE_SET = new Set<string>(DEFAULT_TRUE);

/**
 * Local calendar date as YYYY-MM-DD, avoiding the UTC shift that
 * toISOString() introduces for users behind UTC.
 */
export const localDateStr = (d: Date): string => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
};

/**
 * Project one database row onto the backup shape.
 *
 * Nulls, empty arrays/objects/strings and columns at their database default are
 * left out: an omitted column means "use the default" on import, so this is
 * lossless while keeping the file small and readable.
 */
export const projectRow = (table: string, row: Record<string, unknown>): Record<string, unknown> => {
    const cfg = TABLES_BY_NAME.get(table);
    const allowed = cfg?.columns
        ? new Set([...cfg.columns, ...denormalizedFieldsFor(table)])
        : null;
    const redact = new Set(cfg?.redact ?? []);
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
        if (value === null || value === undefined) continue;
        if (Array.isArray(value) && value.length === 0) continue;
        if (typeof value === 'string' && value === '') continue;
        if (key === 'user_id' || key === 'vault') continue;
        if (redact.has(key)) continue;
        if (allowed && !allowed.has(key)) continue;
        if (value === false && DEFAULT_FALSE_SET.has(key)) continue;
        if (value === true && DEFAULT_TRUE_SET.has(key)) continue;
        if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0) continue;
        out[key] = value;
    }
    return out;
};
