/**
 * Ad-hoc ("Mark taken now") and scheduled doses on the Health page.
 *
 * The failure this guards against: a "taken now" log is written with no
 * schedule_id and no scheduled_for, so nothing that joins on schedules can see
 * it. If no part of the UI reads those logs, clicking "Mark taken now" silently
 * does nothing from the user's point of view.
 */
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('./resolve-ts-extensions.mjs', import.meta.url);

const { dueDosesForDate, unscheduledLogsForDate, isoDate } = await import('../src/utils/health.ts');
const { doseScore, healthScoreFor } = await import('../src/utils/healthScore.ts');

let pass = 0, fail = 0;
const check = (name, cond, detail = '') => {
    if (cond) { pass++; console.log(`  ok   ${name}`); }
    else { fail++; console.log(` FAIL  ${name}${detail ? ` -> ${detail}` : ''}`); }
};

const read = rel => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

const DAY = '2026-12-31';
const med = { id: 'med-1', name: 'Vitamin D', kind: 'supplement', is_active: true };
const schedule = {
    id: 'sched-1', medication_id: 'med-1', time_of_day: '08:00:00', days_of_week: [1, 2, 3, 4, 5, 6, 7],
};
const log = (over = {}) => ({
    id: 'log-1', medication_id: 'med-1', status: 'taken',
    schedule_id: null, scheduled_for: null, taken_at: `${DAY}T12:00:00.000Z`,
    ...over,
});

console.log('\n== unscheduled logs for a day ==');
const adHoc = log();
const earlier = log({ id: 'log-0', taken_at: `${DAY}T09:00:00.000Z` });
const yesterday = log({ id: 'log-y', taken_at: '2026-12-30T12:00:00.000Z' });
const scheduledLog = log({ id: 'log-s', schedule_id: 'sched-1', scheduled_for: `${DAY}T08:00:00.000Z` });
const orphaned = log({ id: 'log-o', scheduled_for: `${DAY}T08:00:00.000Z`, taken_at: null });
const logs = [adHoc, earlier, yesterday, scheduledLog, orphaned];

const todayLogs = unscheduledLogsForDate(logs, DAY);
check('ad-hoc doses taken today are returned', todayLogs.some(item => item.id === 'log-1'));
check('scheduled doses are not double-counted', !todayLogs.some(item => item.id === 'log-s'));
check('other days are excluded', !todayLogs.some(item => item.id === 'log-y'));
check('logs orphaned by a deleted schedule stay on their day', todayLogs.some(item => item.id === 'log-o'));
check('newest first', todayLogs.map(item => item.id).join(',') === 'log-1,log-0,log-o',
    todayLogs.map(item => item.id).join(','));
check('local day matches todayString', isoDate(new Date(`${DAY}T12:00:00`)) === DAY);

console.log('\n== score includes ad-hoc taken doses ==');
const doses = dueDosesForDate([med], [schedule], [], DAY, new Date(`${DAY}T07:00:00`));
check('scheduled dose with no log is pending', doses.length === 1 && doses[0].status === 'pending',
    doses[0]?.status);
check('no doses and no ad-hoc gives no dose score', doseScore([], 0) === null);
check('ad-hoc taken alone scores 100', doseScore([], 1) === 100);
check('pending scheduled + ad-hoc taken averages 100',
    healthScoreFor(doses, [], null, 1) === 100,
    String(healthScoreFor(doses, [], null, 1)));

console.log('\n== wiring ==');
const page = read('src/Pages/HealthPage.tsx');
const overview = read('src/Components/Dashboard/DomainOverview.tsx');
check('ad-hoc logs are derived for today', /unscheduledLogsForDate\(logs, today\)/.test(page));
check('ad-hoc doses are shown in a taken list', /unscheduledToday\.map\(log =>/.test(page)
    && /Taken without a schedule today/.test(page));
check('ad-hoc doses appear in the breakdown chips', /\.\.\.unscheduledToday\.map\(log =>/.test(page));
check('marking taken now gives a success notice', /marked taken now|logged\./.test(page));
check('a failed dose click gives an error notice', /notify\('error', `Could not mark \$\{dose\.medication\.name\}/.test(page));
check('Add medication can include a schedule time', /id="med-schedule-time"/.test(page)
    && /saveMedicationSchedule\(\{[\s\S]*?medication_id: saved\.id/.test(page));
check('Add time requires an explicit time', /disabled=\{busy \|\| !scheduleTime\[medication\.id!\]|Add schedule/.test(page));
check('dashboard counts ad-hoc doses too', /unscheduledLogsForDate\(logs, today\)/.test(overview));

console.log(`\n${fail ? 'FAIL' : 'ALL PASS'}: ${pass} checks, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
