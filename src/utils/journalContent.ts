import { stripHtml } from './noteContent';

export interface JournalDocument {
    version: 1;
    morning: string;
    midday: string;
    evening: string;
    links: string[];
}

const emptyDocument = (): JournalDocument => ({
    version: 1,
    morning: '',
    midday: '',
    evening: '',
    links: [],
});

/** Read the structured journal format while keeping old plain-text entries valid. */
export const parseJournalDocument = (
    value?: string | null,
    fields?: Pick<JournalDocument, 'morning' | 'midday' | 'evening' | 'links'>,
): JournalDocument => {
    if (
        fields &&
        (fields.morning ||
            fields.midday ||
            fields.evening ||
            fields.links.length > 0)
    ) {
        /**
         * An entry that predates the split has all of its text in `journal_entry`
         * and nothing in the two halves. That text belongs in the evening: it was
         * written at the end of a day, and there is nothing to suggest otherwise.
         *
         * Only when `value` is genuinely legacy, though -- that is, when it does
         * not parse as the structured format. Once a row has been saved by this
         * format, `value` always starts with `{` and the two halves are the whole
         * truth.
         *
         * This used to fall back to `fields.morning` in that case, which meant an
         * evening you had not written in was silently filled with a copy of the
         * morning -- and because the page then autosaved, that copy was written
         * back to `journal_evening`. It ratcheted: every reload of a day with an
         * empty evening duplicated the morning into it and persisted the result,
         * so entries quietly doubled up. Reading `value` is the only case that
         * justifies inventing an evening at all.
         */
        const legacyEvening = fields.evening || (
            value && !value.trim().startsWith('{') ? value : ''
        );
        return {
            ...emptyDocument(),
            ...fields,
            evening: legacyEvening,
            links: fields.links ?? [],
        };
    }
    if (!value) return emptyDocument();
    try {
        const parsed: unknown = JSON.parse(value);
        if (
            parsed &&
            typeof parsed === 'object' &&
            'morning' in parsed &&
            'evening' in parsed
        ) {
            const document = parsed as Partial<JournalDocument>;
            return {
                ...emptyDocument(),
                ...document,
                morning: typeof document.morning === 'string' ? document.morning : '',
                midday: typeof document.midday === 'string' ? document.midday : '',
                evening: typeof document.evening === 'string' ? document.evening : '',
                links: Array.isArray(document.links)
                    ? document.links.filter((link): link is string => typeof link === 'string')
                    : [],
            };
        }
    } catch {
        // Existing journal entries were plain text, not JSON.
    }
    return { ...emptyDocument(), evening: `<p>${value}</p>` };
};

export const serializeJournalDocument = (document: JournalDocument): string =>
    JSON.stringify(document);

export const journalDocumentText = (document: JournalDocument): string =>
    stripHtml(`${document.morning} ${document.midday} ${document.evening}`).trim();

export const journalWordCount = (document: JournalDocument): number => {
    const text = journalDocumentText(document);
    return text ? text.split(/\s+/).length : 0;
};

/**
 * The longest topic a journal may carry.
 *
 * Kept generous enough for a nested path such as `health/sleep/deep`, and
 * bounded so a pasted URL fragment cannot become a bubble. A tag over this
 * length is rejected outright rather than cut down: truncating it would silently
 * invent a second topic beside the one the user wrote.
 */
export const MAX_TOPIC_LENGTH = 64;

/** Letters, digits, `_`, `-`, and `/` between non-empty segments. */
const TOPIC_SHAPE = /^[\p{L}\p{N}_-]+(?:\/[\p{L}\p{N}_-]+)*$/u;

/**
 * The canonical form of a topic, or null when it cannot be one.
 *
 * Used for both sources of a topic -- typed hashtags and the stored
 * `journal_links` list -- so the two can never disagree about what a valid
 * anchor is. Obsidian's rules are the reference: tags are case-insensitive, may
 * nest with `/`, and a purely numeric tag is not a tag (`#2026` is a year, not a
 * subject).
 */
export const normalizeTopicLabel = (raw: string | null | undefined): string | null => {
    if (!raw) return null;
    let label = raw.trim();
    if (label.startsWith('#')) label = label.slice(1).trim();
    label = label.toLowerCase();
    if (!label || label.length > MAX_TOPIC_LENGTH) return null;
    if (!TOPIC_SHAPE.test(label)) return null;
    // A tag needs at least one non-numeric character somewhere in the path.
    if (!/[^\d]/.test(label)) return null;
    return label;
};

/**
 * Hashtags are explicit, low-friction topic anchors written in the entry itself.
 *
 * The tokenizer is deliberately more forgiving than the old whitespace-only
 * regex: `(#work)`, `"#work"` and `#health/sleep` are all real tags, while
 * `C#`, `abc#def`, a URL fragment and `ticket #1234` are not. That matters
 * because a missed tag silently loses a day from a topic's evidence, and a
 * wrongly captured number becomes a permanent bubble that means nothing.
 */
export const journalTopicSuggestions = (document: JournalDocument): string[] => {
    const text = journalDocumentText(document);
    const topics = new Set<string>();
    /**
     * One non-tag character before the `#`, so a tag glued to a word (`abc#def`)
     * or to another marker (`##heading`, `&#35;`) cannot match. The excluded set
     * also includes `/`, which keeps a URL's `/#fragment` out without needing a
     * full URL parser.
     */
    const token = /(^|[^\p{L}\p{N}_#/&])#([\p{L}\p{N}_-]+(?:\/[\p{L}\p{N}_-]+)*)/gu;
    for (const match of text.matchAll(token)) {
        const label = normalizeTopicLabel(match[2]);
        if (!label) continue;
        const index = match.index ?? 0;
        const before = text.slice(Math.max(0, index - 160), index);
        // A bare URL that happens to contain `#topic` is a link, not an anchor.
        // Anchored to the end so only a URL running right up to the `#` counts:
        // an `@handle` earlier in the sentence must not make the tag after it
        // look like part of an address.
        const urlLike = /(?:https?:\/\/|www\.)\S*$/i.test(before)
            || /[\w.+-]+@[\w-]+\.[\w.-]+\S*$/.test(before);
        if (urlLike) continue;
        topics.add(label);
    }
    return [...topics];
};

