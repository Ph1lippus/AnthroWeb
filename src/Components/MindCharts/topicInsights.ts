/**
 * The statistical layer over journal topics.
 *
 * A topic bubble already says how often a subject recurs. It does not say what
 * the days carrying it were *like*, which is the question the graph exists to
 * answer. This module turns the same logs into associations: each topic's days,
 * its average mood, the average on the days it is absent, and the topics that
 * travel with it.
 *
 * Two rules decide every number here.
 *
 *  - "Other days" means the rated days that do *not* carry the topic. Comparing a
 *    topic against a baseline that includes its own days shrinks the difference
 *    the comparison is trying to show, and a topic present half the time would
 *    look far weaker than it is.
 *  - A sample under three rated days is not compared at all. Two good days are a
 *    coincidence, and presenting them as an effect is how a chart teaches
 *    someone to trust a number that means nothing.
 *
 * Kept free of React and of any storage so it runs in a verify script and stays
 * client-side. `daily_logs` is sealed by the vault; a server-side topic table
 * would leak the taxonomy the vault exists to hide.
 */

import type { DailyLog } from '../../services/dailyLogService';
import { meanMood, moodFor, moodTone } from '../../utils/moodSeries';
import { journalDocumentText, parseJournalDocument } from '../../utils/journalContent';
import type { TopicAlias } from '../../utils/topicAliases';
import { aliasWordsByTopic, buildTopicAliasMap } from '../../utils/topicAliases';
import { rangeStart } from './range';
import { topicLabelsForLog } from './graph';

export interface TopicBacklink {
    date: string;
    mood: number | null;
    morning: number | null;
    evening: number | null;
    /** A short plain-text excerpt of that day's entry, or empty. */
    excerpt: string;
}

export interface TopicAssociation {
    /** Canonical, lower-case, and the key used everywhere else. */
    key: string;
    /** What the page prints, always with a leading `#`. */
    label: string;
    /** How many days carried the topic. */
    days: number;
    /** Newest first, the same order the backlink list starts in. */
    dates: string[];
    /** How many of those days had any rating at all. */
    ratedDays: number;
    /** Mean mood on the topic's rated days, or null. */
    mood: number | null;
    /** How many rated days the topic was absent from. */
    otherRatedDays: number;
    /** Mean mood on the rated days the topic was absent from, or null. */
    otherMood: number | null;
    /** `mood - otherMood`; positive means the topic's days were better. */
    delta: number | null;
    low: number;
    mid: number;
    high: number;
    firstDate: string;
    lastDate: string;
    backlinks: TopicBacklink[];
}

export interface TopicInsights {
    topics: TopicAssociation[];
    byKey: ReadonlyMap<string, TopicAssociation>;
    /** Mean mood over every rated day in the window. */
    baseline: number | null;
    ratedDays: number;
    /** First date the window includes, or null for all time. */
    windowStart: string | null;
    /** Alias prose words that point at a canonical topic. */
    aliasWords: ReadonlyMap<string, string[]>;
}

export interface RelatedTopic {
    key: string;
    label: string;
    sharedDays: number;
    sharedDates: string[];
    /** Mean mood on the days both topics appeared. */
    mood: number | null;
    /** `mood - baseline`, so the pairing can be read as better or worse. */
    delta: number | null;
}

/**
 * A day that speaks about a topic without carrying its anchor.
 *
 * The text is split around the hit instead of being returned as one HTML blob,
 * so the page can mark the exact word without ever injecting journal text as
 * markup. `before` and `after` carry their own ellipsis when the context was
 * cut.
 */
export interface UnlinkedMention {
    date: string;
    mood: number | null;
    before: string;
    match: string;
    after: string;
}

export interface TopicSignals {
    weighs: TopicAssociation[];
    lifts: TopicAssociation[];
}

/** Under this many rated days, a topic is described but never compared. */
export const MIN_SIGNAL_RATED_DAYS = 3;
/** Smaller differences than this are noise, not a signal worth ranking. */
export const SIGNAL_MIN_DELTA = 0.5;
/** A shared pair needs at least two days before it is worth showing. */
export const MIN_RELATED_DAYS = 2;
/** Below this length a plain word is too common to be a useful mention hint. */
export const MIN_MENTION_LEAF = 3;

const EXCERPT_LIMIT = 180;
const MENTION_CONTEXT = 80;

const avg = (values: readonly number[]): number | null =>
    values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;

/** The whole entry as plain text, or an empty string when it has no prose. */
const textFor = (log: DailyLog | undefined): string => {
    if (!log) return '';
    if (!log.journal_entry && !log.journal_morning && !log.journal_evening) return '';
    const document = parseJournalDocument(log.journal_entry, {
        morning: log.journal_morning ?? '',
        midday: '',
        evening: log.journal_evening ?? '',
        // Deliberately empty: `parseJournalDocument` treats a non-empty `links`
        // list as proof that the split columns are authoritative, and the stored
        // links are not text. Passing them here made a structured entry with any
        // stored link parse to an empty document, so every backlink excerpt
        // disappeared while its date and mood stayed.
        links: [],
    });
    return journalDocumentText(document).replace(/\s+/g, ' ').trim();
};

const excerptFor = (log: DailyLog | undefined): string => {
    const text = textFor(log);
    if (text.length <= EXCERPT_LIMIT) return text;
    return `${text.slice(0, EXCERPT_LIMIT - 1).trimEnd()}…`;
};

/**
 * The last segment of a nested topic.
 *
 * `#health/sleep` is a subject in its own right, but the word a reader would
 * write in prose is "sleep". Matching on the leaf is what lets unlinked mentions
 * find the text that belongs to the nested topic rather than requiring the whole
 * path in the sentence.
 */
export const topicLeaf = (key: string): string =>
    key.split('/').filter(Boolean).pop() ?? key;

/** Escape a label for a regular expression. Labels are word-shaped, but never assume. */
const escapeRegExp = (value: string): string =>
    value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Remove things that look like links before looking for prose mentions.
 *
 * A URL's path can contain the topic word and a bare address can contain an
 * `@`, neither of which is the writer talking about the subject. Replacing them
 * with spaces keeps the remaining text intact for the snippet.
 */
const scrubNonProse = (text: string): string =>
    text
        .replace(/\bhttps?:\/\/\S+/gi, ' ')
        .replace(/\bwww\.\S+/gi, ' ')
        .replace(/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/gi, ' ');

/**
 * Every topic in the window, with its days and its mood contrast.
 *
 * `maxDays` follows the page's range control exactly, through the same
 * `rangeStart` helper the band chart and tiles use, so no two parts of Mind
 * Charts can describe different windows.
 */
export const buildTopicInsights = (
    logs: readonly DailyLog[],
    maxDays: number | null,
    aliases: readonly TopicAlias[] = [],
): TopicInsights => {
    const start = rangeStart(maxDays);
    const aliasMap = buildTopicAliasMap(aliases);
    const scoped = logs
        .filter(log => typeof log.log_date === 'string' && log.log_date.length > 0)
        .filter(log => start === null || log.log_date >= start)
        .sort((a, b) => (a.log_date < b.log_date ? -1 : 1));

    const logByDate = new Map<string, DailyLog>();
    const dayMood = new Map<string, number | null>();
    for (const log of scoped) {
        logByDate.set(log.log_date, log);
        dayMood.set(log.log_date, meanMood(log));
    }

    const ratedMoods = [...dayMood.values()].filter((mood): mood is number => mood !== null);
    const baseline = avg(ratedMoods);
    const ratedDays = ratedMoods.length;

    const byKey = new Map<string, Set<string>>();
    for (const log of scoped) {
        // One day counts once per topic even if the word was tagged twice.
        const seen = new Set<string>();
        for (const label of topicLabelsForLog(log, aliasMap)) {
            if (seen.has(label)) continue;
            seen.add(label);
            const dates = byKey.get(label) ?? new Set<string>();
            dates.add(log.log_date);
            byKey.set(label, dates);
        }
    }

    const topics: TopicAssociation[] = [];
    for (const [key, dateSet] of byKey) {
        const dates = [...dateSet].sort((a, b) => (a < b ? 1 : -1));
        const moods = dates
            .map(date => dayMood.get(date) ?? null)
            .filter((mood): mood is number => mood !== null);
        const mood = avg(moods);
        const otherMoods = [...dayMood.entries()]
            .filter(([date]) => !dateSet.has(date))
            .map(([, value]) => value)
            .filter((value): value is number => value !== null);
        const otherMood = avg(otherMoods);

        let low = 0, mid = 0, high = 0;
        for (const value of moods) {
            const tone = moodTone(value);
            if (tone === 'low') low++;
            else if (tone === 'mid') mid++;
            else if (tone === 'high') high++;
        }

        const backlinks: TopicBacklink[] = dates.map(date => {
            const log = logByDate.get(date);
            return {
                date,
                mood: dayMood.get(date) ?? null,
                morning: moodFor(log, 'morning'),
                evening: moodFor(log, 'evening'),
                excerpt: excerptFor(log),
            };
        });

        topics.push({
            key,
            label: `#${key}`,
            days: dates.length,
            dates,
            ratedDays: moods.length,
            mood,
            otherRatedDays: otherMoods.length,
            otherMood,
            delta: mood !== null && otherMood !== null ? mood - otherMood : null,
            low,
            mid,
            high,
            firstDate: dates[dates.length - 1],
            lastDate: dates[0],
            backlinks,
        });
    }

    topics.sort((a, b) => b.days - a.days || a.key.localeCompare(b.key));
    return {
        topics,
        byKey: new Map(topics.map(topic => [topic.key, topic])),
        baseline,
        ratedDays,
        windowStart: start,
        aliasWords: aliasWordsByTopic(aliasMap),
    };
};

/**
 * The topics that most often shared a day with `key`.
 *
 * Ordered by shared days first, then by how far the shared mood sits from the
 * baseline. A pair seen twice with a large swing is more interesting than a pair
 * seen twice at the average; ordering by count alone would bury it.
 */
export const relatedTopicInsights = (
    insights: TopicInsights,
    key: string,
    limit = 6,
): RelatedTopic[] => {
    const topic = insights.byKey.get(key);
    if (!topic) return [];
    const own = new Set(topic.dates);
    const related: RelatedTopic[] = [];

    for (const other of insights.topics) {
        if (other.key === key) continue;
        const sharedDates = other.dates.filter(date => own.has(date));
        if (sharedDates.length < MIN_RELATED_DAYS) continue;
        const moods = sharedDates
            .map(date => other.backlinks.find(link => link.date === date)?.mood ?? null)
            .filter((mood): mood is number => mood !== null);
        const mood = avg(moods);
        related.push({
            key: other.key,
            label: other.label,
            sharedDays: sharedDates.length,
            sharedDates: [...sharedDates].sort((a, b) => (a < b ? 1 : -1)),
            mood,
            delta: mood !== null && insights.baseline !== null ? mood - insights.baseline : null,
        });
    }

    return related
        .sort((a, b) =>
            b.sharedDays - a.sharedDays
            || Math.abs(b.delta ?? 0) - Math.abs(a.delta ?? 0),
        )
        .slice(0, limit);
};

/**
 * Days whose prose names the topic without carrying its anchor.
 *
 * This is Obsidian's "unlinked mentions" idea, but scored against the journal's
 * own window: the result is a list of days that may belong to the topic and are
 * currently invisible to every average on the page. It is deliberately a
 * suggestion, never a link. A word can be a coincidence or a different sense of
 * the same word, so nothing here is counted as evidence until the writer puts the
 * tag in the entry.
 *
 * The rules are narrow on purpose:
 *  - only the leaf of a nested topic is searched (`health/sleep` -> `sleep`);
 *  - a match must be a whole word, and may not sit inside a tag or a URL;
 *  - a day already linked to the topic is a backlink, not a mention;
 *  - a very short leaf is skipped, because `#me` would match half the journal.
 */
export const unlinkedMentions = (
    insights: TopicInsights,
    key: string,
    logs: readonly DailyLog[],
    limit = 12,
): UnlinkedMention[] => {
    const topic = insights.byKey.get(key);
    if (!topic) return [];

    /**
     * The canonical leaf plus every alias word that maps here.
     *
     * A day that says "work" is worth suggesting for a `#career` topic when
     * `work` is one of its aliases; matching only `career` would hide exactly
     * the entries the alias exists to rescue. Longer words are tried first so
     * `#sleep` wins over an alias `#sle`.
     */
    const words = [...new Set([
        topicLeaf(key),
        ...(insights.aliasWords.get(key) ?? []),
    ])]
        .filter(word => word.length >= MIN_MENTION_LEAF)
        .sort((a, b) => b.length - a.length);
    if (words.length === 0) return [];

    // `/`, `#`, `_` and `-` are all word-adjacent here: a match may not be part
    // of `#sleep`, `health/sleep`, `workshop` or `re-work`.
    const pattern = new RegExp(
        `(^|[^\\p{L}\\p{N}_/#-])(${words.map(escapeRegExp).join('|')})(?=$|[^\\p{L}\\p{N}_/#-])`,
        'iu',
    );

    const linked = new Set(topic.dates);
    const mentions: UnlinkedMention[] = [];
    const needles = words.map(word => word.toLowerCase());

    const candidates = logs
        .filter(log => typeof log.log_date === 'string' && log.log_date.length > 0)
        .filter(log => insights.windowStart === null || log.log_date >= insights.windowStart)
        .filter(log => !linked.has(log.log_date))
        // A cheap raw-string pass before the DOM parse. Scanning a year of
        // entries with `textFor` on every selection would be noticeable; most
        // days can be dismissed by reading the stored fields directly. A word
        // split across inline markup (`wo<b>rk</b>`) can slip past this, which is
        // acceptable for a suggestion that is never counted as evidence.
        .filter(log => {
            const raw = `${log.journal_entry ?? ''} ${log.journal_morning ?? ''} ${log.journal_evening ?? ''}`
                .toLowerCase();
            return needles.some(needle => raw.includes(needle));
        })
        .sort((a, b) => (a.log_date < b.log_date ? 1 : -1));

    for (const log of candidates) {
        const text = scrubNonProse(textFor(log));
        if (!text) continue;
        const hit = pattern.exec(text);
        if (!hit) continue;

        const start = (hit.index ?? 0) + hit[1].length;
        const end = start + hit[2].length;
        const from = Math.max(0, start - MENTION_CONTEXT);
        const to = Math.min(text.length, end + MENTION_CONTEXT);
        mentions.push({
            date: log.log_date,
            mood: meanMood(log),
            before: `${from > 0 ? '…' : ''}${text.slice(from, start).replace(/\s+/g, ' ').trimStart()}`,
            match: hit[2],
            after: `${text.slice(end, to).replace(/\s+/g, ' ').trimEnd()}${to < text.length ? '…' : ''}`,
        });

        if (mentions.length >= limit) break;
    }

    return mentions;
};

/**
 * The strongest positive and negative associations, for the two signal columns.
 *
 * `weighs` and `lifts` are disjoint by construction and each is capped, so a
 * single good week cannot fill both columns with the same topic.
 */
export const topicSignals = (
    insights: TopicInsights,
    options: { minRatedDays?: number; minDelta?: number; limit?: number } = {},
): TopicSignals => {
    const minRatedDays = options.minRatedDays ?? MIN_SIGNAL_RATED_DAYS;
    const minDelta = options.minDelta ?? SIGNAL_MIN_DELTA;
    const limit = options.limit ?? 4;

    const eligible = insights.topics.filter(topic =>
        topic.ratedDays >= minRatedDays
        // The baseline has to be a real sample too. A topic present on nine of
        // ten rated days would otherwise be ranked against the one day left,
        // which is a comparison with a single coincidence.
        && topic.otherRatedDays >= minRatedDays
        && topic.days >= 2
        && topic.delta !== null
        && Math.abs(topic.delta) >= minDelta,
    );

    return {
        lifts: eligible
            .filter(topic => (topic.delta ?? 0) > 0)
            .sort((a, b) => (b.delta ?? 0) - (a.delta ?? 0))
            .slice(0, limit),
        weighs: eligible
            .filter(topic => (topic.delta ?? 0) < 0)
            .sort((a, b) => (a.delta ?? 0) - (b.delta ?? 0))
            .slice(0, limit),
    };
};
