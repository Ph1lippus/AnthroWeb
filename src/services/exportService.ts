import { supabase, getCurrentUserId } from './supabaseClient';
import { isVaultOpen } from './vault/keyring';
import { getUserDailyLogs } from './dailyLogService';
import { downloadTextFile } from '../utils/exportFiles';
import { readingsFromLog } from '../utils/wellbeing';
import type { WellbeingBearing } from '../utils/wellbeing';

export type ExportRangeDays = 7 | 14 | 30 | 90 | null;

/**
 * Reference names, so an export reads as data rather than as a graph of ids.
 *
 * The rows keep their ids out and their names in: a transaction says "Groceries"
 * and "Main account" instead of two uuids that mean nothing to the reader. The
 * map is built once before the table workers start, which is why tables can
 * still be fetched six at a time.
 */
interface ExportRefs {
    account: Map<string, string>;
    category: Map<string, string>;
    medication: Map<string, string>;
    schedule: Map<string, string>;
    food: Map<string, string>;
}

interface TableExportConfig {
    table: string;
    dateColumn?: string;
    columns?: string[];
    redact?: string[];
    skip?: boolean;
    denormalize?: (row: Record<string, unknown>, refs: ExportRefs) => Record<string, unknown>;
}

const nameOf = (map: Map<string, string>, id: unknown): string | undefined =>
    id == null ? undefined : map.get(String(id));

const TABLES: TableExportConfig[] = [
    {
        table: 'daily_logs',
        dateColumn: 'log_date',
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
    { table: 'goals', columns: ['domain', 'title', 'metric', 'start_value', 'target_value', 'start_date', 'target_date', 'status', 'metadata', 'notes'] },
    { table: 'daily_habit_logs', dateColumn: 'log_date', columns: ['log_date', 'habit_id', 'completed'] },
    { table: 'habits', columns: ['id', 'name', 'description', 'is_active'] },
    {
        table: 'body_measurements',
        dateColumn: 'measure_date',
        columns: [
            'measure_date', 'weight', 'body_fat', 'body_fat_method', 'waist', 'hips',
            'neck', 'shoulders', 'chest', 'bicep_left_flexed', 'thigh_left',
            'calf_left', 'waist_hip_ratio', 'ffmi', 'bmr',
        ],
    },
    {
        table: 'workout_completion_log',
        dateColumn: 'workout_date',
        columns: [
            'id', 'workout_date', 'name', 'completed', 'intensity', 'duration_minutes',
            'distance_km', 'calories', 'avg_hr', 'max_hr', 'machine', 'start_time',
            'body_weight', 'notes',
        ],
    },
    {
        table: 'workout_exercises_log',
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
        columns: [
            'session_date', 'duration_minutes', 'session_type', 'mode', 'started_at',
            'ended_at', 'planned_minutes', 'break_minutes', 'notes',
        ],
    },
    {
        table: 'study_history',
        dateColumn: 'history_date',
        columns: [
            'history_date', 'total_study_minutes', 'total_break_minutes',
            'session_count', 'average_session_length',
        ],
    },
    { table: 'abstinence_goals', dateColumn: 'start_date', columns: ['name', 'start_date', 'end_date', 'target_days', 'notes'] },
    { table: 'abstinence_history', dateColumn: 'start_date', columns: ['name', 'start_date', 'end_date', 'duration_days', 'notes'] },
    { table: 'custom_measurement_logs', dateColumn: 'log_date', columns: ['measurement_id', 'log_date', 'value'] },
    { table: 'custom_measurements', columns: ['id', 'name', 'unit'] },
    {
        table: 'academic_grades',
        columns: ['course_name', 'grade', 'weight', 'attendance_grade', 'attendance_weight', 'notes'],
    },
    {
        table: 'academic_assessments',
        columns: ['course_name', 'name', 'grade', 'weight', 'is_completed', 'due_date'],
    },
    // --- Nutrition ---
    {
        table: 'foods',
        columns: [
            'name', 'brand', 'serving_amount', 'serving_unit', 'calories', 'protein',
            'carbs', 'fat', 'fiber', 'sugar', 'sodium', 'hydration_ml', 'is_favorite', 'notes',
        ],
    },
    {
        table: 'food_entries',
        dateColumn: 'log_date',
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
        columns: ['name', 'kind', 'currency', 'opening_balance', 'institution', 'is_archived', 'notes'],
    },
    {
        table: 'finance_categories',
        columns: ['name', 'kind', 'color', 'is_archived'],
    },
    {
        table: 'finance_transactions',
        dateColumn: 'occurred_on',
        columns: ['occurred_on', 'amount', 'kind', 'payee', 'note', 'is_cleared'],
        denormalize: (row, refs) => {
            const out = { ...row };
            delete out.account_id;
            delete out.category_id;
            delete out.transfer_account_id;
            delete out.recurring_id;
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
        columns: ['period', 'period_start', 'amount', 'rollover'],
        denormalize: (row, refs) => {
            const out = { ...row };
            delete out.category_id;
            const category = nameOf(refs.category, row.category_id);
            if (category) out.category = category;
            return out;
        },
    },
    {
        table: 'finance_recurring',
        dateColumn: 'next_due_on',
        columns: ['name', 'amount', 'kind', 'frequency', 'interval_count', 'next_due_on', 'end_on', 'auto_post', 'is_active', 'note'],
        denormalize: (row, refs) => {
            const out = { ...row };
            delete out.account_id;
            delete out.category_id;
            const account = nameOf(refs.account, row.account_id);
            if (account) out.account = account;
            const category = nameOf(refs.category, row.category_id);
            if (category) out.category = category;
            return out;
        },
    },
    {
        table: 'investment_holdings',
        columns: ['symbol', 'name', 'exchange', 'currency', 'quantity', 'avg_cost', 'price_source', 'manual_price', 'manual_price_on', 'notes', 'is_archived'],
        denormalize: (row, refs) => {
            const out = { ...row };
            delete out.account_id;
            const account = nameOf(refs.account, row.account_id);
            if (account) out.account = account;
            return out;
        },
    },
    {
        table: 'investment_prices',
        dateColumn: 'price_date',
        columns: ['symbol', 'price_date', 'close', 'currency', 'source'],
    },
    // --- Health ---
    {
        table: 'medications',
        columns: ['kind', 'name', 'dose_amount', 'dose_unit', 'form', 'start_on', 'end_on', 'is_active', 'notes'],
    },
    {
        table: 'medication_schedules',
        columns: ['time_of_day', 'days_of_week', 'starts_on', 'ends_on'],
        denormalize: (row, refs) => {
            const out = { ...row };
            delete out.medication_id;
            const medication = nameOf(refs.medication, row.medication_id);
            if (medication) out.medication = medication;
            return out;
        },
    },
    {
        table: 'medication_logs',
        dateColumn: 'scheduled_for',
        columns: ['scheduled_for', 'taken_at', 'status', 'dose_amount', 'dose_unit', 'note'],
        denormalize: (row, refs) => {
            const out = { ...row };
            delete out.medication_id;
            delete out.schedule_id;
            const medication = nameOf(refs.medication, row.medication_id);
            if (medication) out.medication = medication;
            return out;
        },
    },
    {
        table: 'pain_entries',
        dateColumn: 'pain_date',
        columns: ['pain_date', 'pain_time', 'intensity', 'depth', 'regions', 'types', 'duration_minutes', 'triggers', 'description'],
    },
    // Never export secrets or private journal content.
    { table: 'google_calendar_tokens', skip: true },
    { table: 'notes', skip: true },
    { table: 'user_settings', skip: true },
];

const TABLES_BY_NAME = new Map(TABLES.map(t => [t.table, t]));

const hasUserId = (table: string): boolean => table !== 'gpa_scale_bands';

/**
 * Local calendar date as YYYY-MM-DD, avoiding the UTC shift that
 * toISOString() introduces for users behind UTC.
 */
const localDateStr = (d: Date): string => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
};

const projectRow = (table: string, row: Record<string, unknown>): Record<string, unknown> => {
    const cfg = TABLES_BY_NAME.get(table);
    const allowed = cfg?.columns ? new Set(cfg.columns) : null;
    const redact = new Set(cfg?.redact ?? []);
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
        if (value === null || value === undefined) continue;
        if (Array.isArray(value) && value.length === 0) continue;
        if (key === 'user_id' || key === 'vault') continue;
        if (redact.has(key)) continue;
        if (allowed && !allowed.has(key)) continue;
        out[key] = value;
    }
    return out;
};

const cutoffFor = (days: ExportRangeDays): string | null => {
    if (days === null) return null;
    const d = new Date();
    // "N days" means N calendar days including today.
    d.setDate(d.getDate() - (days - 1));
    return localDateStr(d);
};

const inWindow = (value: unknown, cutoff: string | null): boolean => {
    if (cutoff === null) return true;
    if (value === null || value === undefined) return true;
    const str = String(value).slice(0, 10);
    return str >= cutoff;
};

// ---------------------------------------------------------------------------
// Self-describing schema so any consumer (human or AI) understands the export
// without external documentation. In particular, the daily-log activity habits
// (gym / cardio / mobility) are day-level booleans that are *separate* from the
// detailed workout session tables.
// ---------------------------------------------------------------------------
const ACTIVITY_HABIT_DESC =
    'Boolean day-level "activity habit". True when the user did this kind of ' +
    'session that day. This is a simple yes/no for the whole day and is separate ' +
    'from the detailed workout rows in workout_completion_log / ' +
    'workout_exercises_log, which describe what was actually done.';

const EXPORT_SCHEMA = {
    overview:
        'AnthroWeb personal tracking export. Top-level keys are table names; each ' +
        'holds an array of rows. `profile` comes first and holds the core body ' +
        'profile. _meta holds export metadata. _schema (this object, last) documents ' +
        'every table and column, including units and semantics. Date-based tables are ' +
        'filtered to the requested range; reference/config tables are always included ' +
        'in full. Empty tables are omitted, and their schema sections are omitted too. ' +
        'Books, projects and other private content are intentionally excluded. Private ' +
        'journal text and secrets are never exported.',
    range: {
        rangeDays:
            'Requested lookback in days (7, 14, 30 or 90) or null for "all time".',
        dateFiltering:
            'For tables with a date column, only rows whose date is >= ' +
            '(export date - (rangeDays - 1) days) are included, so "7 days" means ' +
            'exactly the last 7 calendar days including today. Rows with a null date ' +
            'are retained. Tables without a date column are always fully exported.',
    },
    units: {
        sleep_duration: 'hours',
        water: 'millilitres (ml)',
        phone_usage: 'minutes',
        steps: 'count',
        weight: 'kilograms (kg)',
        body_fat: 'percent',
        body_temperature: 'degrees Celsius',
        blood_pressure: 'mmHg',
        heart_rate: 'beats per minute (bpm)',
        distance_km: 'kilometres',
        duration_minutes: 'minutes',
        calories: 'kilocalories (kcal)',
        protein: 'grams (g)',
        carbs: 'grams (g)',
        fat: 'grams (g)',
        fiber: 'grams (g)',
        sugar: 'grams (g)',
        sodium: 'milligrams (mg)',
        hydration_ml: 'millilitres (ml)',
        waist_hip_ratio: 'ratio',
        ffmi: 'fat-free mass index',
        bmr: 'kilocalories (kcal)',
        mood: 'integer rating 1-10 (stored as the mood factor of wellbeing_readings)',
        morning_feel: 'integer rating 0-10',
        wellbeing: 'wellbeing_readings is an object of seven 1-10 integer factor ratings, three slots per day',
        daily_score: 'integer score 0-100',
        intensity: 'integer rating 1-10',
        finance_amount: 'money in the account currency; always positive, kind carries the sign',
        investment_quantity: 'number of shares/units (fractional allowed)',
        dose_amount: 'amount in dose_unit',
    },
    tables: {
        daily_logs: {
            description:
                'One row per calendar day. Combines sleep, vitals, nutrition, habits, ' +
                'wellbeing, activity and the computed daily score.',
            columns: {
                log_date: 'ISO date (YYYY-MM-DD) of the day.',
                wake_time: 'Wake time (HH:MM, local).',
                bedtime: 'Bedtime (HH:MM, local).',
                sleep_duration: 'Sleep duration in hours.',
                morning_feel: 'Subjective morning feel rating, 0-10.',
                calories: 'Calories consumed (kcal).',
                protein: 'Protein (g).',
                carbs: 'Carbohydrates (g).',
                fat: 'Fat (g).',
                water: 'Water intake (ml).',
                morning_systolic: 'Morning systolic blood pressure (mmHg).',
                morning_diastolic: 'Morning diastolic blood pressure (mmHg).',
                morning_bpm: 'Morning heart rate (bpm).',
                evening_systolic: 'Evening systolic blood pressure (mmHg).',
                evening_diastolic: 'Evening diastolic blood pressure (mmHg).',
                evening_bpm: 'Evening heart rate (bpm).',
                body_temperature: 'Body temperature (°C).',
                daily_score: 'Computed daily score, 0-100.',
                morning_routine: 'Boolean habit: completed morning routine.',
                evening_routine: 'Boolean habit: completed evening routine.',
                fruit_serving: 'Boolean habit: had a fruit serving.',
                studied: 'Boolean habit: studied.',
                journal: 'Boolean habit: journaled.',
                stretching: 'Boolean habit: stretched.',
                reading: 'Boolean habit: read.',
                no_sleep: 'Boolean: had no sleep that night.',
                gym: ACTIVITY_HABIT_DESC + ' "gym" = a gym/strength-training session.',
                cardio: ACTIVITY_HABIT_DESC + ' "cardio" = a cardio session.',
                mobility: ACTIVITY_HABIT_DESC + ' "mobility" = a mobility/flexibility session.',
                steps: 'Integer. Total steps walked during the whole day, including days without a logged workout.',
                phone_usage: 'Integer minutes of phone screen time that day.',
                cheat_day: 'Boolean: day off the food plan (macros stored as typed but excluded from the score).',
                project_work_done: 'Boolean: worked on a project that day.',
                wellbeing_readings: 'Object keyed by morning, afternoon and evening. Each slot holds mood, anxiety, stress, energy, focus, irritability and loneliness as integers 1-10. For mood, energy and focus higher is better; for anxiety, stress, irritability and loneliness higher means more of it. Days rated before this shape existed are exported with their day-level values folded in: the six original factors under evening, and mood in the slot its legacy column represented.',
                nutrition_source: 'Which writer last set the macro totals: manual or food_log.',
            },
        },
        goals: {
            description: 'Long-range targets owned by a feature domain (weight, GPA, money, reading, study, custom).',
            columns: {
                domain: 'Which feature evaluates progress.',
                title: 'Human-readable goal title.',
                metric: 'Optional metric name.',
                start_value: 'Value when the goal started.',
                target_value: 'Value the goal is aiming at.',
                start_date: 'ISO start date.',
                target_date: 'ISO deadline.',
                status: 'active, achieved, paused or abandoned.',
                metadata: 'JSON with domain-specific pointers.',
                notes: 'Free-text notes.',
            },
        },
        daily_habit_logs: {
            description: 'Per-habit completion records for custom habits.',
            columns: {
                log_date: 'ISO date (YYYY-MM-DD).',
                habit_id: 'Foreign key to habits.id.',
                completed: 'Boolean: habit completed that day.',
            },
        },
        habits: {
            description: 'Habit definitions.',
            columns: {
                id: 'Habit id.',
                name: 'Habit name.',
                description: 'Optional habit description.',
                is_active: 'Boolean: habit is active.',
            },
        },
        body_measurements: {
            description: 'Periodic body measurements (usually weekly).',
            columns: {
                measure_date: 'ISO date (YYYY-MM-DD).',
                weight: 'Body weight (kg).',
                body_fat: 'Body fat percentage.',
                body_fat_method: 'Method used to estimate body fat (scale/calipers/navy/manual).',
                waist: 'Waist circumference (cm).',
                hips: 'Hip circumference (cm).',
                neck: 'Neck circumference (cm).',
                shoulders: 'Shoulder circumference (cm).',
                chest: 'Chest circumference (cm).',
                bicep_left_flexed: 'Left bicep (flexed) circumference (cm).',
                thigh_left: 'Left thigh circumference (cm).',
                calf_left: 'Left calf circumference (cm).',
                waist_hip_ratio: 'Waist-to-hip ratio.',
                ffmi: 'Fat-free mass index.',
                bmr: 'Basal metabolic rate (kcal).',
            },
        },
        workout_completion_log: {
            description:
                'One row per completed workout session. Multiple sessions per day are allowed.',
            columns: {
                id: 'Workout session id (join key for workout_exercises_log.workout_completion_id).',
                workout_date: 'ISO date (YYYY-MM-DD) of the session.',
                name: 'Session name/title.',
                completed: 'Boolean: session completed.',
                intensity: 'Subjective intensity rating, 1-10.',
                duration_minutes: 'Session duration (minutes).',
                distance_km: 'Distance covered (km), for cardio sessions.',
                calories: 'Calories burned estimate (kcal).',
                avg_hr: 'Average heart rate (bpm).',
                max_hr: 'Maximum heart rate (bpm).',
                machine: 'Machine used (cardio).',
                start_time: 'Session start time (HH:MM).',
                body_weight: 'Body weight snapshot (kg) when the session was saved.',
                notes: 'Free-text notes.',
            },
        },
        workout_exercises_log: {
            description: 'Exercises performed within a workout session.',
            columns: {
                workout_completion_id: 'Foreign key to workout_completion_log.id.',
                exercise_name: 'Exercise name.',
                activity_type: 'Exercise type: strength, cardio or mobility.',
                position: 'Order of the exercise within the session.',
                reps: 'Repetitions (strength).',
                weight: 'Weight used (kg).',
                body_weight: 'Body weight snapshot (kg).',
                sets_detail: 'JSON: per-set reps/weight details.',
                duration_minutes: 'Duration (minutes), for cardio/mobility.',
                distance_km: 'Distance (km), for cardio.',
                machine_level: 'Machine resistance/program level (cardio).',
                machine_incline: 'Machine incline (cardio).',
                machine_speed: 'Machine speed (cardio).',
                hr_max: 'Maximum heart rate during this exercise (bpm).',
                hr_1_min: 'Heart rate 1 minute after (bpm).',
                hr_2_min: 'Heart rate 2 minutes after (bpm).',
                calories: 'Calories burned for this exercise (kcal).',
                avg_hr: 'Average heart rate (bpm).',
                avg_watts: 'Average power (watts).',
                max_watts: 'Maximum power (watts).',
                cardio_segments: 'JSON: cardio interval segments.',
                completed: 'Boolean: exercise completed.',
                planned: 'Boolean: exercise was part of the plan.',
                notes: 'Free-text notes.',
            },
        },
        study_sessions: {
            description: 'Study/break sessions.',
            columns: {
                session_date: 'ISO date (YYYY-MM-DD).',
                duration_minutes: 'Session duration (minutes).',
                session_type: 'study or break.',
                mode: 'countdown, stopwatch or interval.',
                started_at: 'Start timestamp (ISO).',
                ended_at: 'End timestamp (ISO).',
                planned_minutes: 'Planned duration (minutes).',
                break_minutes: 'Break time (minutes).',
                notes: 'Free-text notes.',
            },
        },
        study_history: {
            description: 'Daily aggregated study statistics.',
            columns: {
                history_date: 'ISO date (YYYY-MM-DD).',
                total_study_minutes: 'Total study minutes that day.',
                total_break_minutes: 'Total break minutes that day.',
                session_count: 'Number of sessions.',
                average_session_length: 'Average session length (minutes).',
            },
        },
        abstinence_goals: {
            description: 'Abstinence goals (tracked streaks).',
            columns: {
                name: 'Goal name.',
                start_date: 'Start date (ISO).',
                end_date: 'End date (ISO), if set.',
                target_days: 'Target number of days.',
                notes: 'Free-text notes.',
            },
        },
        abstinence_history: {
            description: 'Completed abstinence streaks.',
            columns: {
                name: 'Goal name.',
                start_date: 'Start date (ISO).',
                end_date: 'End date (ISO).',
                duration_days: 'Duration (days).',
                notes: 'Free-text notes.',
            },
        },
        custom_measurement_logs: {
            description: 'Values for user-defined custom measurements.',
            columns: {
                measurement_id: 'Foreign key to custom_measurements.id.',
                log_date: 'ISO date (YYYY-MM-DD).',
                value: 'Measured value.',
            },
        },
        custom_measurements: {
            description: 'User-defined measurement definitions.',
            columns: {
                id: 'Measurement id.',
                name: 'Measurement name.',
                unit: 'Unit of measurement.',
            },
        },
        academic_grades: {
            description: 'Course-level grades.',
            columns: {
                course_name: 'Course name.',
                grade: 'Grade value.',
                weight: 'Weight of the grade.',
                attendance_grade: 'Attendance grade.',
                attendance_weight: 'Weight of attendance.',
                notes: 'Free-text notes.',
            },
        },
        academic_assessments: {
            description: 'Assessments (exams, quizzes, etc.) per course.',
            columns: {
                course_name: 'Course name.',
                name: 'Assessment name.',
                grade: 'Grade value.',
                weight: 'Weight of the assessment.',
                is_completed: 'Boolean: completed.',
                due_date: 'Due date (ISO).',
            },
        },
        foods: {
            description: 'User-authored food templates with per-serving nutrition.',
            columns: {
                name: 'Food name.',
                brand: 'Optional brand.',
                serving_amount: 'Serving size the nutrition values describe.',
                serving_unit: 'Unit of serving_amount (g, ml, etc.).',
                calories: 'Calories per serving (kcal).',
                protein: 'Protein per serving (g).',
                carbs: 'Carbohydrates per serving (g).',
                fat: 'Fat per serving (g).',
                fiber: 'Fiber per serving (g).',
                sugar: 'Sugar per serving (g).',
                sodium: 'Sodium per serving (mg).',
                hydration_ml: 'Fluid contribution per serving (ml); null = derive from serving_amount and serving_unit.',
                is_favorite: 'Boolean: pinned food.',
                notes: 'Free-text notes.',
            },
        },
        food_entries: {
            description: 'What was eaten on a day; macros are a snapshot, not a live join to foods.',
            columns: {
                log_date: 'ISO date (YYYY-MM-DD).',
                meal: 'breakfast, lunch, dinner, snack or water (hydration).',
                food: 'Name of the saved food this came from, when there was one.',
                name: 'Entry name as recorded.',
                quantity: 'Servings eaten.',
                unit: 'Serving unit.',
                calories: 'Calories for this entry (kcal).',
                protein: 'Protein for this entry (g).',
                carbs: 'Carbohydrates for this entry (g).',
                fat: 'Fat for this entry (g).',
                fiber: 'Fiber for this entry (g).',
                sugar: 'Sugar for this entry (g).',
                sodium: 'Sodium for this entry (mg).',
                hydration_ml: 'Fluid contribution for this entry (ml); null = derive from quantity and volume unit, 0 = excluded.',
                source: 'manual, saved or paste.',
                raw_text: 'The original pasted/typed text, when the entry came from a paste.',
                sort_order: 'Order within the meal.',
            },
        },
        finance_accounts: {
            description: 'Manually maintained money accounts. Balance is opening_balance plus transactions.',
            columns: {
                name: 'Account name.',
                kind: 'checking, savings, cash, credit, investment, loan or other.',
                currency: 'ISO 4217 currency code.',
                opening_balance: 'Balance before any exported transaction.',
                institution: 'Optional institution.',
                is_archived: 'Boolean: hidden from the active list.',
                notes: 'Free-text notes.',
            },
        },
        finance_categories: {
            description: 'Income and expense categories.',
            columns: {
                name: 'Category name.',
                kind: 'income, expense or transfer.',
                color: 'Optional UI colour.',
                is_archived: 'Boolean: hidden from the active list.',
            },
        },
        finance_transactions: {
            description: 'One row per income, expense or transfer. Amounts are positive; kind carries the sign.',
            columns: {
                occurred_on: 'ISO date (YYYY-MM-DD).',
                account: 'Account name.',
                transfer_account: 'Second account name for transfers.',
                category: 'Category name, when set.',
                amount: 'Positive amount in the account currency.',
                kind: 'income, expense or transfer.',
                payee: 'Optional payee.',
                note: 'Free-text note.',
                is_cleared: 'Boolean: reconciled.',
            },
        },
        finance_budgets: {
            description: 'One budget per category per period window.',
            columns: {
                category: 'Category name.',
                period: 'month or week.',
                period_start: 'ISO first day of the budget window.',
                amount: 'Budget amount.',
                rollover: 'Boolean: unused amount rolls over.',
            },
        },
        finance_recurring: {
            description: 'Recurring income/expense rules.',
            columns: {
                name: 'Rule name.',
                account: 'Account name.',
                category: 'Category name, when set.',
                amount: 'Positive amount.',
                kind: 'income or expense.',
                frequency: 'daily, weekly, biweekly, monthly, quarterly or yearly.',
                interval_count: 'Every N periods.',
                next_due_on: 'ISO next due date.',
                end_on: 'Optional ISO end date.',
                auto_post: 'Boolean: post automatically.',
                is_active: 'Boolean: rule is live.',
                note: 'Free-text note.',
            },
        },
        investment_holdings: {
            description: 'Manually entered investment positions. The daily price job only writes prices.',
            columns: {
                symbol: 'Ticker symbol.',
                name: 'Instrument name.',
                exchange: 'Exchange code.',
                currency: 'ISO 4217 currency code.',
                quantity: 'Number of shares/units.',
                avg_cost: 'Average cost per unit.',
                account: 'Optional linked finance account name.',
                price_source: 'auto or manual.',
                manual_price: 'Price entered by hand when price_source is manual.',
                manual_price_on: 'ISO date the manual price was quoted.',
                notes: 'Free-text notes.',
                is_archived: 'Boolean: hidden from the active list.',
            },
        },
        investment_prices: {
            description: 'Daily closes keyed by symbol and date.',
            columns: {
                symbol: 'Ticker symbol.',
                price_date: 'ISO date (YYYY-MM-DD).',
                close: 'Closing price per unit.',
                currency: 'ISO 4217 currency code.',
                source: 'Where the price came from.',
            },
        },
        medications: {
            description: 'Medications and supplements; kind separates the two.',
            columns: {
                kind: 'medication or supplement.',
                name: 'Name.',
                dose_amount: 'Amount per dose.',
                dose_unit: 'Unit of dose_amount.',
                form: 'Optional form (tablet, capsule, etc.).',
                start_on: 'Optional ISO start date.',
                end_on: 'Optional ISO end date.',
                is_active: 'Boolean: currently active.',
                notes: 'Free-text notes.',
            },
        },
        medication_schedules: {
            description: 'Recurring dose times. Ad-hoc doses have no schedule row.',
            columns: {
                medication: 'Medication name.',
                time_of_day: 'HH:MM local time.',
                days_of_week: 'ISO weekdays (Monday = 1) the schedule fires on.',
                starts_on: 'Optional ISO start date.',
                ends_on: 'Optional ISO end date.',
            },
        },
        medication_logs: {
            description: 'What was taken or skipped; "missed" is derived, never stored.',
            columns: {
                medication: 'Medication name.',
                scheduled_for: 'The instant the dose was due; null for ad-hoc doses.',
                taken_at: 'When it was actually taken.',
                status: 'taken or skipped.',
                dose_amount: 'Amount taken.',
                dose_unit: 'Unit of dose_amount.',
                note: 'Free-text note.',
            },
        },
        pain_entries: {
            description: 'Pain episodes with intensity, clinical types, free-text description and an optional body map.',
            columns: {
                pain_date: 'ISO date (YYYY-MM-DD).',
                pain_time: 'HH:MM local time, if set.',
                intensity: '0-10.',
                depth: 'superficial, moderate or deep.',
                regions: 'Body regions in the user’s own naming.',
                types: 'Clinical grouping: muscular, joint, nerve, headache, visceral, inflammatory, bone, skin or other.',
                duration_minutes: 'How long the episode lasted.',
                triggers: 'Free-text triggers.',
                description: 'Free-text description in the user’s own words.',
            },
        },
    },
    enums: {
        activity_type: {
            strength: 'Strength/resistance training.',
            cardio: 'Cardiovascular exercise.',
            mobility: 'Mobility/flexibility work.',
        },
        body_fat_method: {
            scale: 'Scale estimate.',
            calipers: 'Caliper measurement.',
            navy: 'US Navy formula.',
            manual: 'Manual entry.',
        },
        mood_scale: 'Integer 1-10 (higher = better).',
        morning_feel_scale: 'Integer 0-10 (higher = better).',
        wellbeing_scale: 'Integer 1-10 per factor per slot; for mood, energy and focus higher = better, and for anxiety, stress, irritability and loneliness higher = more of it.',
    },
};

export interface ExportProgress {
    done: number;
    total: number;
    current: string;
}

const fetchRefs = async (userId: string): Promise<ExportRefs> => {
    const read = async (table: string, columns: string) => {
        const { data, error } = await supabase.from(table).select(columns).eq('user_id', userId);
        if (error) return [] as Record<string, unknown>[];
        return (data ?? []) as unknown as Record<string, unknown>[];
    };

    const [accounts, categories, medications, schedules, foods] = await Promise.all([
        read('finance_accounts', 'id, name'),
        read('finance_categories', 'id, name'),
        read('medications', 'id, name'),
        read('medication_schedules', 'id, medication_id, time_of_day'),
        read('foods', 'id, name'),
    ]);

    const toMap = (rows: Record<string, unknown>[]) =>
        new Map(rows.map(row => [String(row.id), String(row.name ?? '')]));
    const medicationMap = toMap(medications);
    const scheduleMap = new Map(schedules.map(row => {
        const name = medicationMap.get(String(row.medication_id)) ?? 'Medication';
        return [String(row.id), `${name} ${String(row.time_of_day ?? '')}`.trim()];
    }));

    return {
        account: toMap(accounts),
        category: toMap(categories),
        medication: medicationMap,
        schedule: scheduleMap,
        food: toMap(foods),
    };
};

/**
 * The core body profile, before any table.
 *
 * Read from `user_settings` rather than exported as a table: it is one row, it is
 * the context every other number is interpreted against, and an array containing
 * one object is a worse shape for a reader than an object.
 */
const buildProfile = (
    settings: Record<string, unknown> | null,
    measurements: Record<string, unknown>[],
): Record<string, unknown> => {
    if (!settings) return {};
    const profile: Record<string, unknown> = {};

    const dob = settings.date_of_birth ? String(settings.date_of_birth) : null;
    if (dob) {
        profile.date_of_birth = dob;
        const birth = new Date(`${dob.slice(0, 10)}T00:00:00`);
        if (Number.isFinite(birth.getTime())) {
            const now = new Date();
            let age = now.getFullYear() - birth.getFullYear();
            const month = now.getMonth() - birth.getMonth();
            if (month < 0 || (month === 0 && now.getDate() < birth.getDate())) age -= 1;
            profile.age_years = age;
        }
    }

    const copy = (key: string, as?: string) => {
        const value = settings[key];
        if (value === null || value === undefined || value === '') return;
        profile[as ?? key] = value;
    };

    copy('gender');
    copy('height_cm');
    copy('goal');
    copy('activity_level');
    copy('starting_weight', 'starting_weight_kg');
    copy('starting_bodyfat', 'starting_bodyfat_percent');
    copy('target_weight', 'target_weight_kg');
    copy('target_bodyfat', 'target_bodyfat_percent');
    copy('weight_unit');
    copy('display_currency');

    const latest = [...measurements]
        .filter(row => row.measure_date != null && row.weight != null)
        .sort((a, b) => String(a.measure_date).localeCompare(String(b.measure_date)))
        .at(-1);
    if (latest) {
        profile.current_weight_kg = latest.weight;
        profile.current_weight_date = latest.measure_date;
        if (latest.body_fat != null) profile.current_bodyfat_percent = latest.body_fat;
    }

    return profile;
};

export async function exportAllData(
    days: ExportRangeDays,
    onProgress?: (p: ExportProgress) => void,
): Promise<void> {
    if (![7, 14, 30, 90, null].includes(days)) {
        throw new Error('Invalid export range.');
    }

    const userId = await getCurrentUserId();
    if (!userId) throw new Error('You must be signed in to export data.');

    if (!isVaultOpen()) {
        const { data } = await supabase
            .from('daily_logs')
            .select('id')
            .eq('user_id', userId)
            .not('vault', 'is', null)
            .limit(1);
        if (data && data.length > 0) {
            throw new Error('Your vault is locked. Unlock it first, then export.');
        }
    }

    const cutoff = cutoffFor(days);
    const activeTables = TABLES.filter(t => !t.skip);
    const refs = await fetchRefs(userId);

    // Precompute the set of workout session ids inside the requested window so
    // the child table (workout_exercises_log) can be filtered without per-row
    // queries or worker races.
    let inRangeWorkoutIds: Set<string> | null = null;
    if (cutoff) {
        const { data, error } = await supabase
            .from('workout_completion_log')
            .select('id')
            .eq('user_id', userId)
            .gte('workout_date', cutoff);
        if (error) throw error;
        inRangeWorkoutIds = new Set((data ?? []).map((r: { id: string }) => r.id));
    }

    // The profile is fetched up front because it is the first block in the file,
    // and because the latest weight is the one number every other body figure is
    // read against.
    const [settingsResult, measurementsResult] = await Promise.all([
        supabase.from('user_settings').select('*').eq('user_id', userId).maybeSingle(),
        supabase.from('body_measurements').select('measure_date, weight, body_fat').eq('user_id', userId),
    ]);
    const profile = buildProfile(
        (settingsResult.data ?? null) as Record<string, unknown> | null,
        (measurementsResult.data ?? []) as unknown as Record<string, unknown>[],
    );

    const result: Record<string, unknown> = {
        _meta: {
            exportedAt: new Date().toISOString(),
            rangeDays: days,
            failedTables: [] as string[],
        },
    };
    if (Object.keys(profile).length > 0) result.profile = profile;

    const failed: string[] = [];
    const includedTables: string[] = [];

    let done = 0;
    const total = activeTables.length;

    const concurrency = 6;
    const queue = [...activeTables];
    const runOne = async (cfg: TableExportConfig): Promise<void> => {
        try {
            onProgress?.({ done, total, current: cfg.table });
            let rows: Record<string, unknown>[] = [];

            if (cfg.table === 'daily_logs') {
                rows = (await getUserDailyLogs()) as unknown as Record<string, unknown>[];
                // Fold the pre-0051 day-level columns into the evening slot so
                // old days export with the same shape as new ones. Keeping them
                // as a second set of columns would make one reading appear twice
                // and force every consumer to know which era a row came from.
                rows = rows.map(row => {
                    const readings = readingsFromLog(row as unknown as WellbeingBearing);
                    const next = { ...row };
                    if (Object.keys(readings).length > 0) next.wellbeing_readings = readings;
                    else delete next.wellbeing_readings;
                    return next;
                });
            } else {
                let query = supabase.from(cfg.table).select('*');
                if (hasUserId(cfg.table)) query = query.eq('user_id', userId);
                const { data, error } = await query;
                if (error) throw error;
                rows = (data ?? []) as Record<string, unknown>[];
            }

            if (cfg.table === 'workout_exercises_log' && inRangeWorkoutIds) {
                rows = rows.filter(r => inRangeWorkoutIds!.has(String(r.workout_completion_id)));
            }

            if (cfg.dateColumn && cutoff) {
                rows = rows.filter(r => inWindow(r[cfg.dateColumn!], cutoff));
            }

            const projected = rows
                .map(r => (cfg.denormalize ? cfg.denormalize(r, refs) : r))
                .map(r => projectRow(cfg.table, r))
                .filter(r => Object.keys(r).length > 0);

            // Empty tables are omitted rather than written as []. A reader that
            // sees a key expects it to mean something, and the schema below drops
            // the matching section too.
            if (projected.length > 0) {
                result[cfg.table] = projected;
                includedTables.push(cfg.table);
            }
        } catch (err) {
            failed.push(cfg.table);
            console.error(`Export failed for ${cfg.table}:`, err);
        } finally {
            done += 1;
            onProgress?.({ done, total, current: cfg.table });
        }
    };

    const workers: Promise<void>[] = [];
    for (let i = 0; i < concurrency; i++) {
        workers.push((async () => {
            while (queue.length > 0) {
                const cfg = queue.shift();
                if (!cfg) return;
                await runOne(cfg);
            }
        })());
    }
    await Promise.all(workers);

    (result._meta as { failedTables: string[] }).failedTables = failed;

    // Only the sections that actually describe a table in this file. The schema
    // is last, which keeps the data readable from the top down and means a
    // partial reader still sees the profile and the rows before the legend.
    const present = new Set(includedTables);
    result._schema = {
        ...EXPORT_SCHEMA,
        tables: Object.fromEntries(
            Object.entries(EXPORT_SCHEMA.tables).filter(([table]) => present.has(table)),
        ),
    };

    const date = localDateStr(new Date());
    downloadTextFile(`anthroweb-export-${date}.json`, JSON.stringify(result, null, 2), 'application/json');
}

export { downloadTextFile };
