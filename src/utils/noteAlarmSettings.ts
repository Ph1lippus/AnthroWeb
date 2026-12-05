/**
 * Which notes have Auto-Alarms switched on, remembered on this device.
 *
 * Device-local on purpose. The alarms themselves are device-local -- they need
 * this browser's audio and notification permission -- so syncing the switch to
 * an account would promise a ringing phone that has never been granted either.
 *
 * The set is kept in localStorage so the choice survives a reload, and a cached
 * copy gives `useSyncExternalStore` a stable snapshot instead of a fresh `Set`
 * on every read.
 */
import { useSyncExternalStore } from 'react';

const ENABLED_STORAGE_KEY = 'anthroweb:note-alarms:enabled:v1';

const listeners = new Set<() => void>();

let cache: Set<string> | null = null;

function readFromStorage(): Set<string> {
    if (typeof localStorage === 'undefined') return new Set();
    try {
        const raw = localStorage.getItem(ENABLED_STORAGE_KEY);
        if (!raw) return new Set();
        const parsed: unknown = JSON.parse(raw);
        if (!Array.isArray(parsed)) return new Set();
        return new Set(parsed.filter((value): value is string => typeof value === 'string'));
    } catch {
        return new Set();
    }
}

function emit(): void {
    for (const listener of listeners) listener();
}

/** Stable snapshot of the enabled note ids. */
export function getEnabledNoteIds(): ReadonlySet<string> {
    if (!cache) cache = readFromStorage();
    return cache;
}

export function subscribeNoteAlarmSettings(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function isNoteAlarmsEnabled(noteId: string): boolean {
    return getEnabledNoteIds().has(noteId);
}

/** Turn alarms on or off for one note, and persist the choice. */
export function setNoteAlarmsEnabled(noteId: string, enabled: boolean): void {
    const next = new Set(getEnabledNoteIds());
    if (enabled) next.add(noteId);
    else next.delete(noteId);
    if (next.size === getEnabledNoteIds().size && next.has(noteId) === enabled) return;

    cache = next;
    try {
        localStorage.setItem(ENABLED_STORAGE_KEY, JSON.stringify([...next]));
    } catch {
        // Private mode or a full quota: the switch still works for this visit.
    }
    emit();
}

/** Reactive version of `isNoteAlarmsEnabled` for the header pill. */
export function useNoteAlarmsEnabled(noteId: string): boolean {
    return useSyncExternalStore(
        subscribeNoteAlarmSettings,
        () => getEnabledNoteIds().has(noteId),
        () => false,
    );
}
