/**
 * Checks the shared JSON backup schema against the live database shape, and
 * round-trips representative rows through projection and import sanitization.
 *
 * A column that exists in `backupSchema.ts` but not in sql.sql/migrations would
 * fail every import with a PostgREST error; catching it here avoids finding out
 * from a user's restore file.
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { applyAllStatements, splitStatements } from './lib/split-sql.mjs';
import { BACKUP_FORMAT_VERSION, IMPORT_REFS, TABLES, TABLES_BY_NAME, dbNaturalKey, hasUserId, projectRow } from '../src/services/backupSchema.ts';

let pass = 0, fail = 0;
const check = (name, cond, detail = '') => {
    if (cond) { pass++; console.log(`  ok   ${name}`); }
    else { fail++; console.log(`  FAIL ${name}${detail ? ` -> ${detail}` : ''}`); }
};

const db = new PGlite();
await db.exec(`
    create schema if not exists auth;
    create table if not exists auth.users (id uuid primary key);
    do $$ begin
        if not exists (select 1 from pg_roles where rolname = 'authenticated') then
            create role authenticated nologin;
        end if;
    end $$;
    create or replace function auth.uid() returns uuid
        language sql stable as $$ select null::uuid $$;
`);

const sqlFile = readFileSync('sql.sql', 'utf8');
const runnable = sqlFile.split(/^INDEXES\.\s*$/m)[0];
await applyAllStatements(db, runnable);

const dir = 'supabase/migrations';
for (const file of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    for (const statement of splitStatements(readFileSync(`${dir}/${file}`, 'utf8'))) {
        await db.exec(statement).catch(() => {});
    }
}

const { rows } = await db.query(
    "select table_name, column_name from information_schema.columns where table_schema = 'public'",
);
const columnsByTable = new Map();
for (const row of rows) {
    if (!columnsByTable.has(row.table_name)) columnsByTable.set(row.table_name, new Set());
    columnsByTable.get(row.table_name).add(row.column_name);
}

console.log('== backup table/column allowlist vs database ==');
for (const cfg of TABLES) {
    if (cfg.skip) continue;
    const cols = columnsByTable.get(cfg.table);
    if (!cols) {
        check(`table ${cfg.table} exists`, false);
        continue;
    }
    const virtual = new Set([
        ...Object.keys(IMPORT_REFS[cfg.table] ?? {}),
        ...(cfg.table === 'food_entries' ? ['food'] : []),
    ]);
    const unknown = [...(cfg.columns ?? []), ...(cfg.naturalKey ?? [])]
        .filter(c => !cols.has(c) && !virtual.has(c));
    check(`${cfg.table} columns + natural key`, unknown.length === 0, unknown.join(', '));
}

console.log('\n== projection rules ==');
const daily = projectRow('daily_logs', {
    user_id: 'abc', vault: 'sealed', log_date: '2026-12-24',
    gym: false, cheat_day: false, gym_legacy: null,
    calories: 0, wellbeing_readings: {}, morning_mood: 7,
});
check('drops user_id and vault', !('user_id' in daily) && !('vault' in daily));
check('drops default-false booleans', !('gym' in daily) && !('cheat_day' in daily));
check('drops null and empty objects', !('gym_legacy' in daily) && !('wellbeing_readings' in daily));
check('drops redacted legacy mood', !('morning_mood' in daily));
check('keeps meaningful zeros', daily.calories === 0);

const food = projectRow('foods', { name: 'Oats', fiber: null, sugar: 2, is_favorite: false, notes: '' });
check('omits sparse nutrition nulls', !('fiber' in food) && food.sugar === 2);
check('omits default is_favorite and empty notes', !('is_favorite' in food) && !('notes' in food));

const compact = JSON.stringify({ _meta: { version: BACKUP_FORMAT_VERSION }, daily_logs: [daily] });
check('compact JSON has no _schema documentation', !compact.includes('_schema'));
check('versioned format', JSON.parse(compact)._meta.version === BACKUP_FORMAT_VERSION);

console.log('\n== denormalize -> projectRow round-trip ==');
const sampleRefs = {
    account: new Map([['acc-1', 'Main Checking'], ['acc-2', 'Savings']]),
    category: new Map([['cat-1', 'Groceries']]),
    medication: new Map([['med-1', 'Vitamin D']]),
    schedule: new Map([['sch-1', 'Vitamin D 08:00:00']]),
    food: new Map([['food-1', 'Rolled Oats']]),
    habit: new Map([['hab-1', 'Stretch']]),
};
const txCfg = TABLES_BY_NAME.get('finance_transactions');
const txProjected = projectRow('finance_transactions', txCfg.denormalize({
    occurred_on: '2026-12-24', amount: 42, kind: 'expense', payee: 'Market',
    account_id: 'acc-1', category_id: 'cat-1', transfer_account_id: 'acc-2', recurring_id: 'rec-1',
}, sampleRefs));
check('finance_transactions keeps denormalized account, category, transfer_account',
    txProjected.account === 'Main Checking' && txProjected.category === 'Groceries' && txProjected.transfer_account === 'Savings',
    JSON.stringify(txProjected));
check('finance_transactions drops raw *_id foreign keys',
    !('account_id' in txProjected) && !('category_id' in txProjected) && !('transfer_account_id' in txProjected) && !('recurring_id' in txProjected));

const medLogCfg = TABLES_BY_NAME.get('medication_logs');
const medLogProjected = projectRow('medication_logs', medLogCfg.denormalize({
    scheduled_for: '2026-12-24T08:00:00Z', status: 'taken', medication_id: 'med-1', schedule_id: 'sch-1',
}, sampleRefs));
check('medication_logs keeps denormalized medication and schedule',
    medLogProjected.medication === 'Vitamin D' && medLogProjected.schedule === 'Vitamin D 08:00:00',
    JSON.stringify(medLogProjected));

const foodEntryCfg = TABLES_BY_NAME.get('food_entries');
const foodEntryProjected = projectRow('food_entries', foodEntryCfg.denormalize({
    log_date: '2026-12-24', meal: 'breakfast', name: 'Oats', food_id: 'food-1', calories: 190,
}, sampleRefs));
check('food_entries keeps denormalized food and drops food_id',
    foodEntryProjected.food === 'Rolled Oats' && !('food_id' in foodEntryProjected),
    JSON.stringify(foodEntryProjected));

console.log('\n== import allowlist ==');
check('explicit import reference map exists', Object.keys(IMPORT_REFS).length > 0);
check('all reference fields are valid table columns',
    Object.entries(IMPORT_REFS).every(([table, fields]) =>
        Object.keys(fields).every(field => (columnsByTable.get(table) ?? new Set()).has(`${field}_id`)),
    ),
);
check('all dbNaturalKey columns exist on every active table',
    TABLES.filter(t => !t.skip).every(t =>
        dbNaturalKey(t.table).every(col => (columnsByTable.get(t.table) ?? new Set()).has(col)),
    ),
);
check('every active table has an id column for paging',
    TABLES.filter(t => !t.skip).every(t => (columnsByTable.get(t.table) ?? new Set()).has('id')),
);
check('user scoping applied to all exported tables',
    TABLES.filter(t => !t.skip).every(t => hasUserId(t.table) || t.table === 'gpa_scale_bands'),
);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
