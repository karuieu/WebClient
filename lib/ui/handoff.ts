import { getUser, onSessionCleared } from "@/lib/account/session";
import type { ChatImage, ChatTextFile } from "@/lib/messages/vision";
import type { ModelType } from "@/lib/models/catalog";
import type { SkillReference } from "@/lib/messages/skillInvocation";
import type { ArtifactReference } from "@/lib/messages/artifactReference";

export interface FirstMessage {
  content: string;
  model: ModelType;
  webSearch: boolean;
  images: ChatImage[];
  files: ChatTextFile[];
  skill?: SkillReference;
  artifacts?: ArtifactReference[];
}

/**
 * The first message of a chat that couldn't be created after its page was left. Kept in memory, so plaintext never
 * touches the browser's disk, until /new puts it back into the composer.
 */
let unsent: FirstMessage | null = null;
onSessionCleared(() => {
  unsent = null;
});

export const UNSENT_MESSAGE_EVENT = "karui-unsent-message";

/** `owner` is the account that wrote the message: another one may have signed in since. */
export function keepUnsentMessage(message: FirstMessage, owner: string | undefined): void {
  if (!owner || getUser()?.id !== owner) return;
  unsent = message;
  window.dispatchEvent(new Event(UNSENT_MESSAGE_EVENT));
}

export function takeUnsentMessage(): FirstMessage | null {
  const message = unsent;
  unsent = null;
  return message;
}
