import { getUser, onSessionCleared } from "@/lib/account/session";
import type { TurnRequest } from "@/lib/chat/chat";
import { unsentMessage } from "@/lib/core/events";

let unsent: TurnRequest | null = null;

onSessionCleared(() => {
  unsent = null;
});

export function keepUnsentMessage(message: TurnRequest, owner: string | undefined): void {
  if (!owner || getUser()?.id !== owner) return;
  unsent = message;
  unsentMessage.emit();
}

export function takeUnsentMessage(): TurnRequest | null {
  const message = unsent;
  unsent = null;
  return message;
}
