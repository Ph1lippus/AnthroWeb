import { normalizeTopicLabel } from './journalContent';

/**
 * A second name for a topic.
 *
 * Aliases exist because the same subject is rarely written the same way twice:
 * `#job`, `#work` and `#career` are one thing to the person writing them, and
 * three half-sized bubbles to a chart. An alias is deliberately *not* a nested
 * tag. Nesting says "this is a kind of that"; an alias says "this is another
 * spelling of that", which is a different claim and belongs in a different place.
 *
 * Both sides are canonical topic labels (lower-case, `/`-separated where nested),
 * because the stored form has to line up with what `normalizeTopicLabel` accepts
 * from `journal_links` and typed hashtags.
 */
export interface TopicAlias {
    /** The spelling that should be folded into `topic`. */
    alias: string;
    /** The canonical topic it belongs to. */
    topic: string;
}

const asLabel = (value: unknown): string | null =>
    typeof value === 'string' ? normalizeTopicLabel(value) : null;

/**
 * Read the stored JSON without trusting its shape.
 *
 * The column is written by the client, so it can hold anything a previous
 * version or a hand-edited row put there. Invalid entries are dropped rather
 * than thrown away wholesale: one bad row must not disable every alias.
 *
 * First spelling wins for a duplicate alias. The alternative -- last wins --
 * would make the meaning of `#work` depend on the order Postgres happened to
 * return, which is not something a reader could reason about.
 */
export const normalizeTopicAliases = (value: unknown): TopicAlias[] => {
    if (!Array.isArray(value)) return [];

    const aliases: TopicAlias[] = [];
    const seen = new Set<string>();
    for (const entry of value) {
        if (!entry || typeof entry !== 'object') continue;
        const record = entry as Record<string, unknown>;
        const alias = asLabel(record.alias ?? record.from);
        const topic = asLabel(record.topic ?? record.to);
        if (!alias || !topic || alias === topic) continue;
        if (seen.has(alias)) continue;
        seen.add(alias);
        aliases.push({ alias, topic });
    }
    return aliases;
};

/** One lookup table for a render or a save, so a list is not normalised per label. */
export const buildTopicAliasMap = (
    aliases: readonly TopicAlias[] | null | undefined,
): Map<string, string> => {
    const map = new Map<string, string>();
    for (const alias of normalizeTopicAliases(aliases)) {
        map.set(alias.alias, alias.topic);
    }
    return map;
};

/**
 * The canonical topic for a label, following aliases.
 *
 * The loop is bounded by the number of distinct labels seen, not by a fixed
 * depth: an alias chain (`#a` -> `#b` -> `#c`) resolves all the way through,
 * while a cycle (`#a` -> `#b` -> `#a`) stops on the first repeat instead of
 * hanging. Cycles are refused by the settings form, but stored data is not a
 * place to trust.
 */
export const canonicalTopicLabel = (
    raw: unknown,
    map?: ReadonlyMap<string, string> | null,
): string | null => {
    if (typeof raw !== 'string') return null;
    let key = normalizeTopicLabel(raw);
    if (!key || !map || map.size === 0) return key;

    const seen = new Set<string>([key]);
    for (;;) {
        const next = map.get(key);
        if (!next || next === key || seen.has(next)) break;
        seen.add(next);
        key = next;
    }
    return key;
};

/** Canonicalise a list, dropping duplicates and anything invalid. */
export const canonicalTopicLabels = (
    labels: Iterable<string>,
    map?: ReadonlyMap<string, string> | null,
): string[] => {
    const out = new Set<string>();
    for (const label of labels) {
        const canonical = canonicalTopicLabel(label, map);
        if (canonical) out.add(canonical);
    }
    return [...out];
};

/**
 * Whether a list of aliases contains a loop.
 *
 * `canonicalTopicLabel` already stops on a repeat, so a cycle cannot hang the
 * chart. It can still make the meaning of a tag depend on where the walk
 * started (`#a` -> `#b` and `#b` -> `#a` resolve differently), which is not
 * something to store. The settings form refuses a list that contains one, and
 * this is the single place that decides.
 */
export const hasTopicAliasCycle = (aliases: readonly TopicAlias[]): boolean => {
    const map = buildTopicAliasMap(aliases);
    for (const start of map.keys()) {
        const seen = new Set<string>([start]);
        let key = start;
        for (;;) {
            const next = map.get(key);
            if (!next) break;
            if (seen.has(next)) return true;
            seen.add(next);
            key = next;
        }
    }
    return false;
};

const leafOf = (label: string): string =>
    label.split('/').filter(Boolean).pop() ?? label;

/**
 * The prose words that point at each canonical topic.
 *
 * An entry that says "work" is a candidate mention for a `#career` topic when
 * `work` is aliased to `career`. Searching only the canonical leaf would miss
 * every day written in the user's other word for it, which is precisely the
 * day the suggestion is for.
 *
 * The leaves are deduplicated per topic and short ones are kept here; the
 * mention search applies its own floor, so the settings page can still show an
 * alias such as `ai` while the journal search refuses to match half the text.
 */
export const aliasWordsByTopic = (
    map: ReadonlyMap<string, string>,
): Map<string, string[]> => {
    const words = new Map<string, string[]>();
    for (const alias of map.keys()) {
        const target = canonicalTopicLabel(alias, map);
        if (!target) continue;
        const leaf = leafOf(alias);
        if (!leaf) continue;
        const list = words.get(target) ?? [];
        if (!list.includes(leaf)) list.push(leaf);
        words.set(target, list);
    }
    return words;
};
