import type { Chat, Message } from "@/lib/chat/chat";
import { getUser, onSessionCleared } from "@/lib/account/session";

// Decrypted text stays in memory only and is gone on sign-out. A copy from here is only for the screen:
// ChatScreen asks the server before it sends or saves anything.

export type OpenedChat = { chat: Chat; messages: Message[] };

const MAX_CHATS = 20;
const MAX_CHARACTERS = 30_000_000;

const opened = new Map<string, OpenedChat & { owner: string; characters: number }>();
const changes = new Map<string, number>();
let generation = 0;

export function forgetChats(): void {
  generation++;
  opened.clear();
  changes.clear();
}

onSessionCleared(forgetChats);

function charactersOf({ chat, messages }: OpenedChat): number {
  return messages.reduce(
    (sum, message) => sum + message.content.length,
    (chat.summary?.length ?? 0) + chat.title.length,
  );
}

function sameMessages(a: Message[], b: Message[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((message, i) => {
    const other = b[i];
    return (
      message.id === other.id &&
      message.variant_group === other.variant_group &&
      message.content === other.content
    );
  });
}

function store({ chat, messages }: OpenedChat, owner: string): void {
  opened.delete(chat.id);
  const characters = charactersOf({ chat, messages });
  if (characters > MAX_CHARACTERS) return;
  opened.set(chat.id, { chat, messages, owner, characters });
  let total = [...opened.values()].reduce((sum, entry) => sum + entry.characters, 0);
  for (const [oldest, entry] of opened) {
    if (opened.size <= MAX_CHATS && total <= MAX_CHARACTERS) break;
    opened.delete(oldest);
    total -= entry.characters;
  }
}

/** A copy counts only for the account it was made for; another tab may have signed in to another. */
export function openedChat(id: string): OpenedChat | undefined {
  const entry = opened.get(id);
  return entry && entry.owner === getUser()?.id ? entry : undefined;
}

export function rememberChat(entry: OpenedChat): void {
  const owner = getUser()?.id;
  if (owner) store(entry, owner);
}

export function chatChanged(id: string, update?: (entry: OpenedChat) => OpenedChat): void {
  changes.set(id, (changes.get(id) ?? 0) + 1);
  const entry = opened.get(id);
  if (entry && update) store(update(entry), entry.owner);
  else opened.delete(id);
}

export async function refreshChat(id: string, load: () => Promise<OpenedChat>): Promise<OpenedChat> {
  for (;;) {
    const before = { generation, changes: changes.get(id) };
    const loaded = await load();
    if (generation !== before.generation) return loaded;
    if (changes.get(id) !== before.changes) continue;
    const known = openedChat(id);
    const entry = known && sameMessages(known.messages, loaded.messages)
      ? { chat: loaded.chat, messages: known.messages }
      : loaded;
    rememberChat(entry);
    return entry;
  }
}
