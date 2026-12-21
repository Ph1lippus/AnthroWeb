/**
 * Topic aliases and `#` autocomplete.
 *
 * Two small pieces sit between what a person types and what the chart counts:
 *
 *  - an alias folds one spelling into another (`job -> work`) when an entry is
 *    saved and again when Mind Charts reads, so old prose keeps its words and
 *    the statistics still see one subject;
 *  - the autocomplete offers the vocabulary already in use, ranked, without
 *    inventing a second kind of tag.
 *
 * Both are pure functions, so what is tested here is the behaviour and not a
 * rendered popup: invalid stored entries are dropped, chains resolve, cycles
 * are refused, saves canonicalise, and the filter prefers a prefix.
 */
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

// `journalContent` strips HTML through DOMParser. These fixtures only need the
// text, so a minimal shim is enough.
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
    normalizeTopicAliases,
    buildTopicAliasMap,
    canonicalTopicLabel,
    canonicalTopicLabels,
    aliasWordsByTopic,
    hasTopicAliasCycle,
} = await import('../src/utils/topicAliases.ts');
const { filterTopicSuggestions, MAX_TOPIC_SUGGESTIONS } = await import('../src/utils/topicSuggestions.ts');
const { buildTopicInsights, unlinkedMentions } = await import('../src/Components/MindCharts/topicInsights.ts');
const { topicLabelsForLog } = await import('../src/Components/MindCharts/graph.ts');

let pass = 0, fail = 0;
const check = (name, condition, detail = '') => {
    if (condition) { pass++; console.log(`  ok   ${name}`); }
    else { fail++; console.log(` FAIL  ${name}${detail ? ` -> ${detail}` : ''}`); }
};

const log = (date, links = [], morning = null, entry = null) => ({
    log_date: date,
    journal_links: links,
    morning_mood: morning,
    evening_mood: null,
    journal_entry: entry,
    journal_morning: null,
    journal_evening: null,
});

console.log('\n== stored aliases are read defensively ==');
{
    const aliases = normalizeTopicAliases([
        { alias: 'Job', topic: 'Work' },
        { alias: 'job', topic: 'Career' },       // duplicate alias: first wins
        { alias: 'same', topic: 'same' },         // not an alias at all
        { alias: '1234', topic: 'work' },         // numeric-only tag
        { alias: '', topic: 'work' },
        { alias: 'remote', topic: 'work' },
        null,
        'nonsense',
    ]);
    check('only valid, distinct aliases survive', aliases.length === 2,
        JSON.stringify(aliases));
    check('case is folded on both sides', aliases[0]?.alias === 'job' && aliases[0]?.topic === 'work',
        JSON.stringify(aliases[0]));
    check('first spelling of a duplicate alias wins', aliases[0]?.topic === 'work',
        JSON.stringify(aliases[0]));
    check('non-array input is empty, not a throw', normalizeTopicAliases('x').length === 0);
}

console.log('\n== canonicalisation follows chains and survives cycles ==');
{
    const chain = buildTopicAliasMap(normalizeTopicAliases([
        { alias: 'job', topic: 'work' },
        { alias: 'work', topic: 'career' },
    ]));
    check('a two-step chain resolves to its end', canonicalTopicLabel('job', chain) === 'career');
    check('an intermediate label resolves too', canonicalTopicLabel('work', chain) === 'career');
    check('unrelated labels are unchanged', canonicalTopicLabel('sleep', chain) === 'sleep');
    check('normalisation still applies', canonicalTopicLabel('#Job', chain) === 'career');
    check('an invalid label is null', canonicalTopicLabel('1234', chain) === null);

    const loop = normalizeTopicAliases([
        { alias: 'a', topic: 'b' },
        { alias: 'b', topic: 'a' },
    ]);
    check('a cycle is reported', hasTopicAliasCycle(loop));
    check('a cycle does not hang resolution', ['a', 'b'].includes(canonicalTopicLabel('a', buildTopicAliasMap(loop))));
    check('an ordinary list has no cycle', !hasTopicAliasCycle(normalizeTopicAliases([{ alias: 'job', topic: 'work' }])));
}

console.log('\n== a save stores canonical labels without duplicates ==');
{
    const map = buildTopicAliasMap(normalizeTopicAliases([
        { alias: 'job', topic: 'work' },
        { alias: 'career', topic: 'work' },
    ]));
    const saved = canonicalTopicLabels(['Job', 'work', '#career', 'sleep', 'job'], map);
    check('three spellings collapse to one', saved.filter(label => label === 'work').length === 1,
        JSON.stringify(saved));
    check('an unrelated topic is kept', saved.includes('sleep'));
    check('the result is canonical, not the typed spelling', !saved.some(label => label === 'job'));

    const aliases = aliasWordsByTopic(map);
    check('alias words are attached to the canonical topic',
        JSON.stringify((aliases.get('work') ?? []).slice().sort()) === '["career","job"]',
        JSON.stringify(aliases.get('work')));
}

console.log('\n== reading a day folds aliases from both sources ==');
{
    const map = buildTopicAliasMap(normalizeTopicAliases([{ alias: 'job', topic: 'work' }]));
    const stored = log('2026-01-01', ['Job']);
    check('the stored link is canonical', JSON.stringify(topicLabelsForLog(stored, map)) === '["work"]',
        JSON.stringify(topicLabelsForLog(stored, map)));

    const typed = log('2026-01-02', [], 8, '<p>Long day at #job, then #work again.</p>');
    check('a typed alias is canonical and deduplicated', JSON.stringify(topicLabelsForLog(typed, map)) === '["work"]',
        JSON.stringify(topicLabelsForLog(typed, map)));
    check('without the table the two spellings stay apart',
        JSON.stringify(topicLabelsForLog(typed).slice().sort()) === '["job","work"]',
        JSON.stringify(topicLabelsForLog(typed)));
}

console.log('\n== aliases merge the statistics, not just the label ==');
{
    const aliases = normalizeTopicAliases([{ alias: 'job', topic: 'work' }]);
    const logs = [
        log('2026-01-01', ['Job'], 8),
        log('2026-01-02', ['Work'], 9),
        log('2026-01-03', ['Work'], 7),
        log('2026-01-04', [], 4),
        log('2026-01-05', [], 5),
    ];

    const merged = buildTopicInsights(logs, null, aliases);
    const work = merged.byKey.get('work');
    check('the alias and the topic are one row', !!work && merged.byKey.get('job') === undefined);
    check('all three days are counted', work?.days === 3, `got ${work?.days}`);
    check('the mood is the mean of those days', work?.mood === 8, `got ${work?.mood}`);
    check('the baseline still excludes all of them', work?.otherMood === 4.5, `got ${work?.otherMood}`);

    const apart = buildTopicInsights(logs, null);
    check('without aliases the same days split in two', apart.topics.length === 2,
        JSON.stringify(apart.topics.map(topic => [topic.key, topic.days])));
    check('the split halves look weaker', apart.byKey.get('work')?.days === 2);
}

console.log('\n== unlinked mentions search the alias words too ==');
{
    const aliases = normalizeTopicAliases([{ alias: 'job', topic: 'work' }]);
    const logs = [
        log('2026-01-01', ['Work'], 5, '<p>#work was fine.</p>'),
        log('2026-01-02', [], 6, '<p>My job was difficult today.</p>'),
    ];
    const insights = buildTopicInsights(logs, null, aliases);
    const mentions = unlinkedMentions(insights, 'work', logs);
    check('the day that names the alias is suggested', mentions.length === 1, JSON.stringify(mentions));
    check('the matched word is the alias', mentions[0]?.match === 'job', JSON.stringify(mentions[0]));
    check('a day already linked is not a suggestion', mentions.every(mention => mention.date !== '2026-01-01'));
}

console.log('\n== autocomplete ranking and limits ==');
{
    const topics = ['work', 'workshop', 'homework', 'sleep', 'Work'];
    check('a prefix match comes before a mid-word match',
        JSON.stringify(filterTopicSuggestions(topics, 'wor')) === '["work","workshop","homework"]',
        JSON.stringify(filterTopicSuggestions(topics, 'wor')));
    check('case and duplicates are folded',
        filterTopicSuggestions(topics, 'WORK').filter(topic => topic === 'work').length === 1);
    check('an empty query preserves the caller ranking',
        JSON.stringify(filterTopicSuggestions(topics, '')) === '["work","workshop","homework","sleep"]',
        JSON.stringify(filterTopicSuggestions(topics, '')));
    check('trailing punctuation does not close the popup',
        JSON.stringify(filterTopicSuggestions(topics, 'wor.')) === '["work","workshop","homework"]',
        JSON.stringify(filterTopicSuggestions(topics, 'wor.')));
    check('a hash in the query is tolerated',
        JSON.stringify(filterTopicSuggestions(topics, '#wor')) === '["work","workshop","homework"]');
    check('no match is an empty list', filterTopicSuggestions(topics, 'zzz').length === 0);
    check('the limit is honoured', filterTopicSuggestions(topics, 'w', 2).length === 2);
    check('the default limit is bounded', MAX_TOPIC_SUGGESTIONS > 0 && MAX_TOPIC_SUGGESTIONS <= 12);
    check('nested topics are suggested by their leaf',
        filterTopicSuggestions(['health/sleep'], 'sleep').length === 1);
}

console.log('\n== the extension is wired, and cannot fight the "/" menu ==');
{
    // Two plugins from `@tiptap/suggestion` share a state slot unless one names
    // its own PluginKey. The editor already runs the "/" menu, so this is not a
    // detail: without the key one of the two popups silently stops working.
    const autocomplete = readFileSync('src/utils/topicAutocomplete.ts', 'utf8');
    check('the topic popup names a distinct plugin key',
        /pluginKey:\s*TOPIC_SUGGESTION_KEY/.test(autocomplete));
    check('the key is a real PluginKey, not the shared default',
        /new PluginKey\('journalTopicAutocomplete'\)/.test(autocomplete));
    check('typing # in code does not open it',
        /isActive\('codeBlock'\)/.test(autocomplete) && /isActive\('code'\)/.test(autocomplete));

    const extensions = readFileSync('src/utils/noteEditorExtensions.ts', 'utf8');
    check('the note editor installs it only when a topic source exists',
        /getTopicSuggestions\s*\?/.test(extensions)
        && /TopicAutocompleteExtension\.configure\(\{\s*getTopics: getTopicSuggestions\s*\}\)/.test(extensions));

    const journal = readFileSync('src/Pages/JournalPage.tsx', 'utf8');
    check('the journal page supplies its topics',
        /<JournalEditor[\s\S]*?topics=\{topics\}/.test(journal));
}

console.log('\n== the folds are visible where a topic is written and read ==');
{
    const breakdown = readFileSync('src/Components/Journal/JournalBreakdown.tsx', 'utf8');
    check('the live breakdown receives the aliases',
        /aliases\?: TopicAlias\[\]/.test(breakdown));
    check('an aliased tag shows where it counts',
        /Counts as #\$\{canonical\}/.test(breakdown));

    const journal = readFileSync('src/Pages/JournalPage.tsx', 'utf8');
    check('the journal page passes its aliases to the breakdown',
        /<JournalBreakdown[\s\S]*?aliases=\{aliases\}/.test(journal));

    const charts = readFileSync('src/Pages/MindChartsPage.tsx', 'utf8');
    check('the chart panel names the number of folds',
        /aliases\.length === 1 \? 'alias folds' : 'aliases fold'/.test(charts));

    const settings = readFileSync('src/Pages/JournalSettingsPage.tsx', 'utf8');
    check('an alias target can be edited without remove-and-re-add',
        /const updateAlias = \(entry: TopicAlias\)/.test(settings)
        && /aria-label=\{`Edit alias \$\{entry\.alias\}`\}/.test(settings));
    check('editing excludes the row being changed from chain resolution',
        /aliases\.filter\(item => item\.alias !== entry\.alias\)/.test(settings));
    check('editing still refuses cycles',
        /hasTopicAliasCycle\(next\)/.test(settings));
}

console.log(`\n${fail === 0 ? 'PASS' : 'FAIL'} ${pass} checks, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
