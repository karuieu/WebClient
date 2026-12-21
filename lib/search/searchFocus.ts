import { onSessionCleared } from "@/lib/account/session";

type SearchFocus = { chatId: string; messageId: string; terms: string[]; openArtifact?: string };

// Kept in memory and never in the URL: on a reload the address reaches our server and its logs, and the
// search terms are plaintext.
let pending: SearchFocus | null = null;
const listeners = new Set<() => void>();

function set(next: SearchFocus | null): void {
  pending = next;
  listeners.forEach((listener) => listener());
}

export function setPendingFocus(focus: SearchFocus): void {
  set(focus);
}

export function subscribePendingFocus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Read without clearing: React's dev double render would lose it; the chat clears it once applied. */
export function peekPendingFocus(chatId: string): SearchFocus | null {
  return pending?.chatId === chatId ? pending : null;
}

export function clearPendingFocus(): void {
  if (pending) set(null);
}

onSessionCleared(clearPendingFocus);
