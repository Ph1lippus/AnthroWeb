/**
 * The topic association layer in `src/Components/MindCharts/topicInsights.ts`.
 *
 * These are the numbers the page puts words to -- "average mood on the days this
 * topic appeared", "on the other days", "these two topics shared four days" --
 * so what is tested is the arithmetic and the guards, not the rendering:
 *
 *  - the comparison baseline genuinely excludes the topic's own days,
 *  - a day counts once even when the word was written twice,
 *  - case and nesting do not split one subject,
 *  - a sample under three rated days is described but never ranked,
 *  - a pair needs two shared days before it is shown,
 *  - and the window is the same window the chart uses.
 */
import { register } from 'node:module';

// `journalContent` strips HTML through DOMParser. A minimal shim is enough for
// these fixtures, which ask only which text is in the document.
if (!globalThis.DOMParser) {
    globalThis.DOMParser = class {
        parseFromString(html) {
            const text = html
                .replace(/<[^>]*>/g, '')
                .replace(/&nbsp;/g, ' ')
                .replace(/&amp;/g, '&')
                .replace(/&lt;/g, '<')
                .replace(/&gt;/g, '>')
                .replace(/&quot;/g, '"');
            return { body: { textContent: text } };
        }
    };
}

register('./resolve-ts-extensions.mjs', import.meta.url);

const {
    buildTopicInsights,
    relatedTopicInsights,
    topicSignals,
    topicLeaf,
    unlinkedMentions,
    MIN_SIGNAL_RATED_DAYS,
    MIN_MENTION_LEAF,
} = await import('../src/Components/MindCharts/topicInsights.ts');

let pass = 0, fail = 0;
const check = (name, condition, detail = '') => {
    if (condition) { pass++; console.log(`  ok   ${name}`); }
    else { fail++; console.log(` FAIL  ${name}${detail ? ` -> ${detail}` : ''}`); }
};

const log = (date, links = [], morning = null, evening = null, entry = null) => ({
    log_date: date,
    journal_links: links,
    morning_mood: morning,
    evening_mood: evening,
    journal_entry: entry,
    journal_morning: null,
    journal_evening: null,
});

const close = (a, b, epsilon = 1e-9) => a !== null && b !== null && Math.abs(a - b) < epsilon;

console.log('\n== the comparison excludes the topic\'s own days ==');
{
    const logs = [
        log('2026-01-01', ['Gym'], 8),
        log('2026-01-02', ['Gym'], 9),
        log('2026-01-03', [], 4),
        log('2026-01-04', [], 5),
    ];
    const insights = buildTopicInsights(logs, null);
    const gym = insights.byKey.get('gym');
    check('the topic is found', !!gym);
    check('it counts two days', gym.days === 2, `got ${gym?.days}`);
    check('its average is 8.5', close(gym.mood, 8.5), `got ${gym?.mood}`);
    check('the other days average 4.5, not the overall 6.5', close(gym.otherMood, 4.5), `got ${gym?.otherMood}`);
    check('so the association is +4', close(gym.delta, 4), `got ${gym?.delta}`);
    check('the overall baseline is still reported', close(insights.baseline, 6.5), `got ${insights.baseline}`);
    check('the day distribution is counted', gym.low === 0 && gym.mid === 0 && gym.high === 2,
        `${gym?.low}/${gym?.mid}/${gym?.high}`);
    check('backlinks are newest first', gym.backlinks[0].date === '2026-01-02', gym.backlinks[0]?.date);
    check('and carry the day\'s mood', gym.backlinks[0].mood === 9);
}

console.log('\n== one day is one mention ==');
{
    const logs = [
        log('2026-02-01', ['Gym', 'gym', 'GYM'], 7),
        log('2026-02-02', ['Gym'], 7),
    ];
    const gym = buildTopicInsights(logs, null).byKey.get('gym');
    check('three spellings on one day count once', gym.days === 2, `got ${gym?.days}`);
    check('and the date appears once', gym.dates.length === 2, `got ${gym?.dates?.length}`);
}

console.log('\n== invalid stored anchors are not topics ==');
{
    const logs = [
        log('2026-03-01', ['2026', '#work', 'health/sleep'], 6),
        log('2026-03-02', ['2026'], 6),
    ];
    const insights = buildTopicInsights(logs, null);
    check('a numeric anchor is dropped', !insights.byKey.has('2026'));
    check('a leading hash is normalised away', insights.byKey.has('work'));
    check('a nested anchor survives', insights.byKey.has('health/sleep'));
    check('and only the valid ones remain', insights.topics.length === 2, `${insights.topics.length} topics`);
}

console.log('\n== typed hashtags and nesting agree with stored links ==');
{
    const entry = JSON.stringify({
        version: 1,
        morning: '<p>a hard day, but I went to the #Gym and wrote about #health/sleep</p>',
        midday: '',
        evening: '',
        links: [],
    });
    const logs = [
        log('2026-04-01', [], 8, null, entry),
        log('2026-04-02', ['Gym', 'health/sleep'], 8),
    ];
    const insights = buildTopicInsights(logs, null);
    check('the typed tag merges with the stored one', insights.byKey.get('gym')?.days === 2,
        `${insights.byKey.get('gym')?.days}`);
    check('the nested tag is its own subject', insights.byKey.get('health/sleep')?.days === 2);
}

console.log('\n== small samples are described but not ranked ==');
{
    const logs = [
        log('2026-05-01', ['Work'], 2),
        log('2026-05-02', ['Work'], 2),
        log('2026-05-03', [], 8),
        log('2026-05-04', [], 8),
        log('2026-05-05', [], 8),
    ];
    const insights = buildTopicInsights(logs, null);
    const work = insights.byKey.get('work');
    check('the topic exists with its two days', work?.days === 2);
    check('its average is stated', close(work.mood, 2));
    const { weighs } = topicSignals(insights);
    check(`under ${MIN_SIGNAL_RATED_DAYS} rated days it is not ranked`,
        !weighs.some(topic => topic.key === 'work'), weighs.map(t => t.key).join(', '));
    check('the reason is the rated-day count', work.ratedDays === 2, `got ${work?.ratedDays}`);
}

console.log('\n== a near-constant topic needs a real baseline ==');
{
    // "Work" on nine of the ten rated days leaves a one-day baseline. The delta
    // can be large, but it is one coincidence, not a comparison.
    const logs = [
        log('2026-05-10', ['Work'], 2),
        log('2026-05-11', ['Work'], 2),
        log('2026-05-12', ['Work'], 2),
        log('2026-05-13', ['Work'], 2),
        log('2026-05-14', ['Work'], 2),
        log('2026-05-15', ['Work'], 2),
        log('2026-05-16', ['Work'], 2),
        log('2026-05-17', ['Work'], 2),
        log('2026-05-18', ['Work'], 2),
        log('2026-05-19', [], 9),
    ];
    const work = buildTopicInsights(logs, null).byKey.get('work');
    check('the topic still reports its rated days', work.ratedDays === 9, `got ${work?.ratedDays}`);
    check('and the baseline size is exposed', work.otherRatedDays === 1, `got ${work?.otherRatedDays}`);
    check('a one-day baseline is not ranked', !topicSignals(buildTopicInsights(logs, null))
        .weighs.some(topic => topic.key === 'work'));
}

console.log('\n== ranking is by contrast, with a floor ==');
{
    const logs = [
        log('2026-06-01', ['Work', 'Sleep'], 2),
        log('2026-06-02', ['Work', 'Sleep'], 3),
        log('2026-06-03', ['Work', 'Sleep'], 4),
        log('2026-06-04', ['Friends'], 9),
        log('2026-06-05', ['Friends'], 9),
        log('2026-06-06', ['Friends'], 8),
        log('2026-06-07', [], 6),
        log('2026-06-08', [], 6),
    ];
    const insights = buildTopicInsights(logs, null);
    const { weighs, lifts } = topicSignals(insights);
    check('Work is in the weighs column', weighs.some(topic => topic.key === 'work'), weighs.map(t => t.key).join(', '));
    check('Friends is in the lifts column', lifts.some(topic => topic.key === 'friends'), lifts.map(t => t.key).join(', '));
    check('Sleep shares Work\'s days and also weighs', weighs.some(topic => topic.key === 'sleep'));
    check('the two columns are disjoint', !weighs.some(topic => lifts.includes(topic)));
    check('the strongest weigh comes first', weighs[0]?.key === 'work' || weighs[0]?.key === 'sleep',
        weighs.map(t => `${t.key}:${t.delta}`).join(', '));
}

console.log('\n== related topics need two shared days ==');
{
    const logs = [
        log('2026-07-01', ['Gym', 'Friends'], 8),
        log('2026-07-02', ['Gym', 'Friends'], 9),
        log('2026-07-03', ['Gym'], 7),
        log('2026-07-04', ['Work'], 4),
    ];
    const insights = buildTopicInsights(logs, null);
    const related = relatedTopicInsights(insights, 'gym');
    check('Friends is related', related.some(pair => pair.key === 'friends'), related.map(p => p.key).join(', '));
    check('Work is not, with only one shared day', !related.some(pair => pair.key === 'work'));
    const friends = related.find(pair => pair.key === 'friends');
    check('two shared days are reported', friends?.sharedDays === 2, `got ${friends?.sharedDays}`);
    check('shared mood is the mean of those days', close(friends.mood, 8.5), `got ${friends?.mood}`);
    check('shared dates are newest first', friends.sharedDates[0] === '2026-07-02', friends.sharedDates?.[0]);
}

console.log('\n== the window matches the page range ==');
{
    const pad = value => String(value).padStart(2, '0');
    const iso = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    const shift = days => {
        const date = new Date();
        date.setDate(date.getDate() - days);
        return iso(date);
    };
    const logs = [
        log(shift(40), ['Old'], 5),
        log(shift(2), ['Recent'], 7),
        log(shift(1), ['Recent'], 7),
    ];
    const scoped = buildTopicInsights(logs, 7);
    check('the old topic is outside', !scoped.byKey.has('old'));
    check('the recent one is inside', scoped.byKey.has('recent'));
    const all = buildTopicInsights(logs, null);
    check('all-time keeps both', all.byKey.has('old') && all.byKey.has('recent'));
}

console.log('\n== excerpts are plain text and bounded ==');
{
    const entry = JSON.stringify({
        version: 1,
        morning: '<p>' + 'word '.repeat(120) + '</p>',
        midday: '',
        evening: '',
        links: [],
    });
    const insights = buildTopicInsights([log('2026-08-01', ['Long'], 5, null, entry)], null);
    const excerpt = insights.byKey.get('long')?.backlinks[0]?.excerpt ?? '';
    check('there is an excerpt', excerpt.length > 0);
    check('it has no tags', !excerpt.includes('<p>'));
    check('it is clamped', excerpt.length <= 181, `got ${excerpt.length}`);
    check('it ends with an ellipsis', excerpt.endsWith('…'));
}

console.log('\n== unlinked mentions ==');
{
    const entry = text => JSON.stringify({
        version: 1,
        morning: `<p>${text}</p>`,
        midday: '',
        evening: '',
        links: [],
    });
    const logs = [
        log('2026-09-01', ['Work'], 3, null, entry('A hard #work day')),
        log('2026-09-02', [], 8, null, entry('I did work on the garden and it helped')),
        log('2026-09-03', [], 5, null, entry('the workshop was fun')),
        log('2026-09-04', [], 6, null, entry('see https://example.com/work now')),
        log('2026-09-05', [], 7, null, entry('nothing to report')),
    ];
    const insights = buildTopicInsights(logs, null);
    const mentions = unlinkedMentions(insights, 'work', logs);
    check('the tagged day is a backlink, not a mention',
        !mentions.some(mention => mention.date === '2026-09-01'),
        mentions.map(m => m.date).join(', '));
    check('a plain prose mention is found',
        mentions.some(mention => mention.date === '2026-09-02'));
    const hit = mentions.find(mention => mention.date === '2026-09-02');
    check('the matched word is isolated', hit?.match === 'work', JSON.stringify(hit?.match));
    check('the surrounding text is kept', /garden/.test(hit?.after ?? ''), hit?.after);
    check('the mention carries the day mood', hit?.mood === 8, `got ${hit?.mood}`);
    check('a longer word is not a mention',
        !mentions.some(mention => mention.date === '2026-09-03'));
    check('a URL is not a mention',
        !mentions.some(mention => mention.date === '2026-09-04'));
    check('a day without the word is not a mention',
        !mentions.some(mention => mention.date === '2026-09-05'));
}

console.log('\n== nested mentions search the leaf ==');
{
    const entry = text => JSON.stringify({
        version: 1, morning: `<p>${text}</p>`, midday: '', evening: '', links: [],
    });
    const logs = [
        log('2026-10-01', ['health/sleep'], 4, null, entry('slept badly')),
        log('2026-10-02', [], 3, null, entry('my sleep was broken')),
        log('2026-10-03', ['sleep'], 6, null, entry('#sleep was fine')),
    ];
    const insights = buildTopicInsights(logs, null);
    check('the leaf is the search word', topicLeaf('health/sleep') === 'sleep', topicLeaf('health/sleep'));
    const mentions = unlinkedMentions(insights, 'health/sleep', logs);
    check('prose about sleep is found',
        mentions.some(mention => mention.date === '2026-10-02'),
        mentions.map(m => m.date).join(', '));
    check('another tag is not an unlinked mention',
        !mentions.some(mention => mention.date === '2026-10-03'));
}

console.log('\n== very short leaves are not searched ==');
{
    const entry = text => JSON.stringify({
        version: 1, morning: `<p>${text}</p>`, midday: '', evening: '', links: [],
    });
    const logs = [
        log('2026-11-01', ['ai'], 5, null, entry('I use ai daily')),
        log('2026-11-02', ['ai'], 6, null, entry('ai again')),
        log('2026-11-03', [], 7, null, entry('ai is everywhere')),
    ];
    check('the floor is three characters', MIN_MENTION_LEAF === 3, String(MIN_MENTION_LEAF));
    const insights = buildTopicInsights(logs, null);
    check('a two-letter topic never becomes a mention hint',
        unlinkedMentions(insights, 'ai', logs).length === 0);
}

console.log('\n== mentions respect the page window ==');
{
    const pad = value => String(value).padStart(2, '0');
    const iso = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    const shift = days => {
        const date = new Date();
        date.setDate(date.getDate() - days);
        return iso(date);
    };
    const entry = text => JSON.stringify({
        version: 1, morning: `<p>${text}</p>`, midday: '', evening: '', links: [],
    });
    const logs = [
        log(shift(40), [], 5, null, entry('work happened long ago')),
        log(shift(2), ['Work'], 7, null, entry('a tagged day')),
    ];
    const insights = buildTopicInsights(logs, 7);
    const mentions = unlinkedMentions(insights, 'work', logs);
    check('an old mention outside the window is not returned',
        !mentions.some(mention => mention.date === shift(40)),
        mentions.map(m => m.date).join(', '));
}

console.log('\n== empty input ==');
{
    const insights = buildTopicInsights([], null);
    check('no topics', insights.topics.length === 0);
    check('no baseline', insights.baseline === null);
    check('no related', relatedTopicInsights(insights, 'nothing').length === 0);
    const signals = topicSignals(insights);
    check('no signals', signals.lifts.length === 0 && signals.weighs.length === 0);
}

console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILURES'}: ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
