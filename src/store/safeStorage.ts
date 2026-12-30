import type { StateStorage } from 'zustand/middleware';

/**
 * localStorage wrapper that never throws (R4.7). Every write is mirrored in memory. When
 * localStorage is unavailable or full, the app keeps running from memory and listeners are
 * told once so the UI can show a non-blocking warning.
 */
const memory = new Map<string, string>();
let usingMemory = false;
let failureReason: string | null = null;
const listeners = new Set<(reason: string) => void>();

function describe(err: unknown): string {
  if (err instanceof DOMException && (err.name === 'QuotaExceededError' || err.code === 22)) {
    return 'Browser storage is full.';
  }
  return 'Browser storage is unavailable (private mode or blocked).';
}

function fallBack(err: unknown) {
  if (usingMemory) return;
  usingMemory = true;
  failureReason = describe(err);
  for (const l of listeners) l(failureReason);
}

function ls(): Storage {
  // Accessing window.localStorage can itself throw (SecurityError).
  return window.localStorage;
}

export const safeStorage: StateStorage = {
  getItem(name) {
    if (usingMemory) return memory.get(name) ?? null;
    try {
      return ls().getItem(name);
    } catch (err) {
      fallBack(err);
      return memory.get(name) ?? null;
    }
  },
  setItem(name, value) {
    memory.set(name, value);
    if (usingMemory) return;
    try {
      ls().setItem(name, value);
    } catch (err) {
      fallBack(err);
    }
  },
  removeItem(name) {
    memory.delete(name);
    if (usingMemory) return;
    try {
      ls().removeItem(name);
    } catch (err) {
      fallBack(err);
    }
  },
};

/** Subscribe to the one-time fallback. Fires immediately if it already happened. */
export function onStorageFallback(listener: (reason: string) => void): () => void {
  listeners.add(listener);
  if (usingMemory && failureReason) listener(failureReason);
  return () => listeners.delete(listener);
}

export function isUsingMemoryStorage(): boolean {
  return usingMemory;
}

/** Test helper. */
export function resetSafeStorageForTests() {
  memory.clear();
  usingMemory = false;
  failureReason = null;
  listeners.clear();
}
