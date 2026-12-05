/**
 * Turning a stored note into ordered text lines for the alarm parser.
 *
 * `stripHtml` is not reusable here. It joins everything across block boundaries
 * into one space-separated string, which is right for search and previews and
 * exactly wrong for this: an `@` block is meaningful because it sits at the start
 * of its own line, and a blank line is meaningful because it closes the block's
 * details. Both pieces of structure are destroyed by flattening the document.
 *
 * So this walks the DOM instead. Every text block -- a paragraph, a heading, a
 * list item's paragraph, a toggle summary -- becomes one or more lines, and the
 * blank block that separates two `@` sections stays blank. `<br>` splits a line,
 * which is how TipTap represents a soft line break inside one paragraph.
 */
export interface NoteAlarmLine {
    text: string;
    /** Nesting level, for diagnostics and future indentation rules. */
    depth: number;
}

const TEXT_BLOCK = new Set([
    'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
    'BLOCKQUOTE', 'PRE', 'SUMMARY',
]);

const LIST = new Set(['UL', 'OL']);

/**
 * The lines inside one text block, split on `<br>`.
 *
 * A trailing empty segment is dropped because TipTap puts a
 * `ProseMirror-trailingBreak` `<br>` in empty blocks to keep the caret
 * paintable. Without this an empty paragraph would read as two blank lines;
 * with it, it reads as the one blank line it is.
 */
function inlineSegments(element: Element): string[] {
    const segments: string[] = [];
    let buffer = '';

    const flush = () => {
        segments.push(buffer);
        buffer = '';
    };

    const visit = (node: Node) => {
        if (node.nodeType === 3) {
            buffer += node.textContent ?? '';
            return;
        }
        if (node.nodeType !== 1) return;

        const el = node as Element;
        if (el.tagName === 'BR') {
            flush();
            return;
        }

        // A block nested inside what should have been a text block. Flatten it
        // into its own lines rather than gluing its text onto this one.
        if (TEXT_BLOCK.has(el.tagName) || LIST.has(el.tagName)) {
            flush();
            for (const child of Array.from(el.childNodes)) visit(child);
            flush();
            return;
        }

        for (const child of Array.from(el.childNodes)) visit(child);
    };

    for (const child of Array.from(element.childNodes)) visit(child);
    flush();

    if (segments.length > 1 && segments[segments.length - 1].trim() === '') {
        segments.pop();
    }

    return segments;
}

/**
 * Text a list item holds directly, outside any nested block.
 *
 * TipTap normally writes `<li><p>text</p></li>`, but hand-written or migrated
 * HTML is often `<li>text<ul>...</ul></li>`. The direct text still belongs to
 * this item, and the nested list is walked separately so it does not get
 * duplicated.
 */
function directInline(element: Element, depth: number, lines: NoteAlarmLine[]): void {
    let buffer = '';

    const flush = () => {
        const text = buffer.trim();
        if (text) lines.push({ text, depth });
        buffer = '';
    };

    for (const child of Array.from(element.childNodes)) {
        if (child.nodeType === 3) {
            buffer += child.textContent ?? '';
            continue;
        }
        if (child.nodeType !== 1) continue;

        const el = child as Element;
        if (el.tagName === 'BR') {
            flush();
            continue;
        }
        if (
            TEXT_BLOCK.has(el.tagName) ||
            LIST.has(el.tagName) ||
            el.tagName === 'DIV' ||
            el.tagName === 'DETAILS' ||
            el.tagName === 'DETAILSCONTENT' ||
            el.tagName === 'LABEL'
        ) {
            flush();
            continue;
        }

        buffer += el.textContent ?? '';
    }

    flush();
}

function walkNode(node: Node, depth: number, lines: NoteAlarmLine[]): void {
    if (node.nodeType === 3) {
        const text = (node.textContent ?? '').trim();
        if (text) lines.push({ text, depth });
        return;
    }
    if (node.nodeType !== 1) return;

    const element = node as Element;
    const tag = element.tagName;

    if (tag === 'BR' || tag === 'HR') {
        lines.push({ text: '', depth });
        return;
    }

    if (LIST.has(tag)) {
        for (const child of Array.from(element.children)) {
            walkNode(child, depth + 1, lines);
        }
        return;
    }

    if (tag === 'LI') {
        directInline(element, depth, lines);
        for (const child of Array.from(element.childNodes)) {
            if (child.nodeType !== 1) continue;
            const childTag = (child as Element).tagName;
            if (childTag === 'BR') {
                lines.push({ text: '', depth });
                continue;
            }
            if (
                TEXT_BLOCK.has(childTag) ||
                LIST.has(childTag) ||
                childTag === 'DIV' ||
                childTag === 'DETAILS' ||
                childTag === 'DETAILSCONTENT'
            ) {
                walkNode(child, depth, lines);
            }
        }
        return;
    }

    if (TEXT_BLOCK.has(tag)) {
        const segments = inlineSegments(element);
        if (tag === 'PRE') {
            for (const line of segments.join('\n').split('\n')) {
                lines.push({ text: line.trim(), depth });
            }
        } else {
            for (const segment of segments) {
                lines.push({ text: segment.trim(), depth });
            }
        }
        return;
    }

    // Containers: div, details, detailsContent, section, article, table rows.
    // Their own text is reached through the block children inside them.
    for (const child of Array.from(element.childNodes)) {
        walkNode(child, depth, lines);
    }
}

/**
 * The DOM-less path, used only if something imports this before a parser exists.
 *
 * Kept deliberately small: the app always has `DOMParser`, so this is a safety
 * net rather than a second implementation worth maintaining in detail.
 */
function fallbackLines(html: string): NoteAlarmLine[] {
    const text = html
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(
            /<\/(p|div|li|ul|ol|h[1-6]|blockquote|pre|summary|details|section|article|tr|td|th)\s*>/gi,
            '\n',
        )
        .replace(/<[^>]*>/g, '')
        .replace(/&nbsp;|&#160;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'");

    return text.split('\n').map(line => ({ text: line.trim(), depth: 0 }));
}

/** Extract the ordered lines of a stored note. */
export function htmlToAlarmLines(html: string): NoteAlarmLine[] {
    if (!html) return [];
    if (typeof DOMParser === 'undefined') return fallbackLines(html);

    const doc = new DOMParser().parseFromString(html, 'text/html');
    const lines: NoteAlarmLine[] = [];
    for (const child of Array.from(doc.body.childNodes)) {
        walkNode(child, 0, lines);
    }
    return lines;
}
