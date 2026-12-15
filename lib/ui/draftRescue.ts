import { onSessionCleared } from "@/lib/account/session";
import { draftOffered } from "@/lib/core/events";

/**
 * Hard reloads lose the
 * draft; sessionStorage/localStorage would leave plaintext on disk after logout.
 */
let rescuedDraft: string | null = null;

export function saveDraft(text: string): void {
  const trimmed = text.trim();
  if (trimmed) rescuedDraft = trimmed;
}

export function offerDraft(text: string): void {
  saveDraft(text);
  draftOffered.emit();
}

export function takeDraft(): string | null {
  const draft = rescuedDraft;
  rescuedDraft = null;
  return draft;
}

export function registerDraftRescue(readDraft: () => string): () => void {
  return onSessionCleared(() => saveDraft(readDraft()));
}
