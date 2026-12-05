/**
 * The open note's unsaved text, published for the alarm scheduler.
 *
 * The notes query only changes after the editor autosaves, which is 1.5 seconds
 * after typing stops. An alarm added in that window would be invisible to the
 * scheduler until the write returned, and a time edited just before leaving the
 * page could ring from the stale cached copy. This store closes that gap: the
 * pane publishes every keystroke, the provider listens, and its own debounce is
 * what keeps the parse from running on each character.
 *
 * Nothing is persisted. The cached query is the durable copy; this is only the
 * live overlay on top of it.
 */
import { useSyncExternalStore } from 'react';

export interface LiveNoteContent {
    title: string;
    content: string;
}

const live = new Map<string, LiveNoteContent>();
const listeners = new Set<() => void>();
let revision = 0;

function emit(): void {
    revision += 1;
    for (const listener of listeners) listener();
}

/** Publish the current editor state for a note. */
export function publishLiveNote(noteId: string, title: string, content: string): void {
    const previous = live.get(noteId);
    if (previous && previous.title === title && previous.content === content) return;
    live.set(noteId, { title, content });
    emit();
}

/** Drop a note's overlay when its pane unmounts. */
export function clearLiveNote(noteId: string): void {
    if (live.delete(noteId)) emit();
}

/** The live copy, or undefined when the note is not open. */
export function getLiveNote(noteId: string): LiveNoteContent | undefined {
    return live.get(noteId);
}

/** Monotonic revision, so `useSyncExternalStore` has a stable snapshot value. */
export function getLiveNoteRevision(): number {
    return revision;
}

export function subscribeLiveNotes(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

/** Re-render whenever any open note publishes or clears its content. */
export function useLiveNoteRevision(): number {
    return useSyncExternalStore(subscribeLiveNotes, getLiveNoteRevision, () => 0);
}
