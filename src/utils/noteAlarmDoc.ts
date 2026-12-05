/**
 * The bridge between the alarm parser and a live ProseMirror document.
 *
 * The parser sees lines of text. The editor needs character positions. This
 * walker is the one place that turns the first into the second, so the bell
 * decoration and follow mode can never disagree about which line ordinal 3 is.
 *
 * ProseMirror text is not one position per character: a hard break or an inline
 * atom occupies one position and contributes no text, and text nodes may start
 * at an offset after their parent opens. Recording the real position of every
 * character as it is walked is what keeps a decoration attached to the correct
 * time instead of drifting by the length of whatever came before it.
 */
import type { Node as PMNode } from '@tiptap/pm/model';
import { parseAlarmLine } from './noteAlarmParser';
import type { AlarmLineMatch } from './noteAlarmParser';

export interface AlarmDocEntry {
    /** Matches `ParsedNoteAlarm.index` from the same document. */
    index: number;
    /** Position of the `@` that starts the time block. */
    from: number;
    /** Position just past the last character of the time block. */
    to: number;
    /** Position where the title decoration starts, or null when there is none. */
    titleFrom: number | null;
    /** Position just past the title, or null when there is none. */
    titleTo: number | null;
    /** The line-level parse, for the start time and the past-time comparison. */
    match: AlarmLineMatch;
}

/**
 * Every recognised `@` line in a document, in document order.
 *
 * The `index` is assigned from the number already collected, not from the line
 * or block number, so blank lines, headings and paragraphs that are not alarms
 * cannot shift it. That is the same rule `parseNoteAlarms` follows.
 */
export function collectAlarmDocEntries(doc: PMNode): AlarmDocEntry[] {
    const entries: AlarmDocEntry[] = [];

    doc.descendants((node, pos) => {
        if (!node.isTextblock) return true;

        const chars: string[] = [];
        const positions: number[] = [];

        node.descendants((child, childPos) => {
            const absolute = pos + 1 + childPos;

            if (child.isText) {
                const text = child.text ?? '';
                for (let i = 0; i < text.length; i++) {
                    chars.push(text[i]);
                    positions.push(absolute + i);
                }
            } else if (child.isLeaf) {
                // Hard breaks and inline atoms are line-ish content that the
                // parser must not see as part of the nearby title.
                chars.push('\n');
                positions.push(absolute);
            }
        });

        const text = chars.join('');
        if (!text.includes('@')) return false;

        let lineStart = 0;
        while (lineStart <= text.length) {
            const breakAt = text.indexOf('\n', lineStart);
            const lineEnd = breakAt === -1 ? text.length : breakAt;
            const line = text.slice(lineStart, lineEnd);
            const match = parseAlarmLine(line);

            if (match && match.matchEnd > match.matchStart) {
                const from = positions[lineStart + match.matchStart];
                const lastTimeChar = positions[lineStart + match.matchEnd - 1];

                if (from !== undefined && lastTimeChar !== undefined) {
                    const hasTitle = match.titleEnd > match.titleStart;
                    const titleFrom = hasTitle
                        ? positions[lineStart + match.matchEnd]
                        : undefined;
                    const lastTitleChar = hasTitle
                        ? positions[lineStart + match.titleEnd - 1]
                        : undefined;

                    entries.push({
                        index: entries.length,
                        from,
                        to: lastTimeChar + 1,
                        titleFrom: titleFrom ?? null,
                        titleTo: lastTitleChar !== undefined ? lastTitleChar + 1 : null,
                        match,
                    });
                }
            }

            if (breakAt === -1) break;
            lineStart = breakAt + 1;
        }

        // Already consumed this block's inline content.
        return false;
    });

    return entries;
}
