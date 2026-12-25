import { supabase, getCurrentUserId } from './supabaseClient';
import { isVaultOpen } from './vault/keyring';
import { getUserDailyLogs } from './dailyLogService';
import { downloadTextFile } from '../utils/exportFiles';
import { readingsFromLog } from '../utils/wellbeing';
import type { WellbeingBearing } from '../utils/wellbeing';
import {
    BACKUP_FORMAT_VERSION, TABLES, TABLES_BY_NAME, hasUserId, localDateStr, projectRow,
} from './backupSchema';
import type { ExportRangeDays, ExportRefs, TableExportConfig } from './backupSchema';

export type { ExportRangeDays };

export interface ExportProgress {
    done: number;
    total: number;
    current: string;
}

const PAGE_SIZE = 1000;

const fetchAllRows = async (
    table: string,
    columns: string,
    userId: string,
): Promise<{ rows: Record<string, unknown>[]; error: Error | null }> => {
    const all: Record<string, unknown>[] = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
        let query = supabase
            .from(table)
            .select(columns)
            .order('id', { ascending: true })
            .range(offset, offset + PAGE_SIZE - 1);
        if (hasUserId(table)) query = query.eq('user_id', userId);
        const { data, error } = await query;
        if (error) return { rows: all, error: new Error(error.message) };
        const page = (data ?? []) as unknown as Record<string, unknown>[];
        all.push(...page);
        if (page.length < PAGE_SIZE) break;
    }
    return { rows: all, error: null };
};

const fetchRefs = async (userId: string): Promise<ExportRefs> => {
    const read = async (table: string, columns: string) => {
        const { rows, error } = await fetchAllRows(table, columns, userId);
        return error ? ([] as Record<string, unknown>[]) : rows;
    };

    const [accounts, categories, medications, schedules, foods, habits] = await Promise.all([
        read('finance_accounts', 'id, name'),
        read('finance_categories', 'id, name'),
        read('medications', 'id, name'),
        read('medication_schedules', 'id, medication_id, time_of_day'),
        read('foods', 'id, name'),
        read('habits', 'id, name'),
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
        habit: toMap(habits),
    };
};

/**
 * The raw body profile from `user_settings`, not a table.
 *
 * Derived figures (age, current weight) are left out: they come from the same
 * settings and body_measurements rows that are already in the backup, so they
 * only duplicated data that could go stale.
 */
const buildProfile = (settings: Record<string, unknown> | null): Record<string, unknown> => {
    if (!settings) return {};
    const profile: Record<string, unknown> = {};
    const copy = (key: string, as?: string) => {
        const value = settings[key];
        if (value === null || value === undefined || value === '') return;
        profile[as ?? key] = value;
    };
    copy('date_of_birth');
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
    return profile;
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
    return String(value).slice(0, 10) >= cutoff;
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

    const { data: settings } = await supabase
        .from('user_settings')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();
    const profile = buildProfile((settings ?? null) as Record<string, unknown> | null);

    const result: Record<string, unknown> = {
        _meta: {
            version: BACKUP_FORMAT_VERSION,
            exportedAt: new Date().toISOString(),
            rangeDays: days,
        },
    };
    if (Object.keys(profile).length > 0) result.profile = profile;

    const failed: string[] = [];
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
                // old days export with the same shape as new ones.
                rows = rows.map(row => {
                    const readings = readingsFromLog(row as unknown as WellbeingBearing);
                    const next = { ...row };
                    if (Object.keys(readings).length > 0) next.wellbeing_readings = readings;
                    else delete next.wellbeing_readings;
                    return next;
                });
            } else {
                const { rows: fetched, error } = await fetchAllRows(cfg.table, '*', userId);
                if (error) throw error;
                rows = fetched;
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

            // Empty tables are omitted rather than written as [].
            if (projected.length > 0) result[cfg.table] = projected;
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

    if (failed.length > 0) {
        (result._meta as { failedTables: string[] }).failedTables = failed;
    }

    const date = localDateStr(new Date());
    downloadTextFile(`anthroweb-export-${date}.json`, JSON.stringify(result), 'application/json');
}

export { downloadTextFile, TABLES_BY_NAME };
