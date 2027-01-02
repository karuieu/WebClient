import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
// What the browser refused to store, so the setting still works until the page closes.
const unsaved = new Map<string, string>();

function read(key: string): string | null {
  const kept = unsaved.get(key);
  if (kept !== undefined) return kept;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function subscribe(notify: () => void): () => void {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

export function useDisplaySetting(key: string): string | null {
  return useSyncExternalStore(subscribe, () => read(key), () => null);
}

export function saveDisplaySetting(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
    unsaved.delete(key);
  } catch {
    unsaved.set(key, value);
  }
  listeners.forEach((notify) => notify());
}
