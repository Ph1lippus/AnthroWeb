/**
 * Ranking for the `#` autocomplete.
 *
 * Kept out of the TipTap extension so it can run without an editor: the rules
 * are the whole behaviour worth testing, and a test that has to mount ProseMirror
 * to prove a filter is a test that will be skipped.
 */

/** How many rows the popup shows. More than this is a list, not a suggestion. */
export const MAX_TOPIC_SUGGESTIONS = 8;

/**
 * The topic names matching what has been typed after `#`.
 *
 * The input order is the caller's ranking -- usually how often the topic has
 * been used -- and is preserved inside each prefix group. A prefix match is
 * always lifted above a mid-word match, because `#wor` should offer `work`
 * before `homework`.
 *
 * The query arrives from TipTap's suggestion regex, which is deliberately
 * permissive: `#work.` and `#work,` reach here with the punctuation attached.
 * Stripping trailing punctuation keeps the popup open while the writer finishes
 * a sentence, instead of silently closing on the full stop.
 */
export const filterTopicSuggestions = (
    topics: readonly string[],
    query: string,
    limit = MAX_TOPIC_SUGGESTIONS,
): string[] => {
    const needle = query
        .trim()
        .toLowerCase()
        .replace(/^#+/, '')
        .replace(/[^\p{L}\p{N}_/-]+$/u, '');

    const seen = new Set<string>();
    const prefix: string[] = [];
    const inside: string[] = [];

    for (const raw of topics) {
        const topic = raw.trim().replace(/^#+/, '').toLowerCase();
        if (!topic || seen.has(topic)) continue;
        if (needle && !topic.includes(needle)) continue;
        seen.add(topic);
        if (needle && topic.startsWith(needle)) prefix.push(topic);
        else inside.push(topic);
    }

    return [...prefix, ...inside].slice(0, Math.max(0, limit));
};
