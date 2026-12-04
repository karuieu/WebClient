// The chats opened in this tab, so going back to one shows it at once. Decrypted text in memory only, never on disk, and
// gone on sign-out. A copy from here is only for the screen: ChatScreen asks the server before it sends or saves anything.

import type { Chat, Message } from "@/lib/chat/chat";
import { getUser, onSessionCleared } from "@/lib/account/session";

export type OpenedChat = { chat: Chat; messages: Message[] };

/** This tab has made a chat. The event carries it, so the chat list shows it without asking the server again. */
export const CHAT_CREATED_EVENT = "karui-chat-created";

const MAX_CHATS = 20;
// Counted in characters. Older messages carry their photos inside, so twenty chats could otherwise fill the tab.
const MAX_CHARACTERS = 30_000_000;

const opened = new Map<string, OpenedChat & { owner: string; characters: number }>();
// Counts what this tab did to a chat, so an answer the server gave before that isn't taken for the current state.
const changes = new Map<string, number>();
// Bumped when everything goes, so a request still on its way can't fill the memory again.
let generation = 0;

export function forgetChats(): void {
  generation++;
  opened.clear();
  changes.clear();
}

onSessionCleared(forgetChats);

function charactersOf({ chat, messages }: OpenedChat): number {
  return messages.reduce((sum, message) => sum + message.content.length, (chat.summary?.length ?? 0) + chat.title.length);
}

function sameMessages(a: Message[], b: Message[]): boolean {
  return a.length === b.length && a.every((message, i) => {
    const other = b[i];
    return message.id === other.id && message.variant_group === other.variant_group && message.content === other.content;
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

/** Another tab may have signed in to another account, so a copy counts only for the account it was made for. */
export function openedChat(id: string): OpenedChat | undefined {
  const entry = opened.get(id);
  return entry && entry.owner === getUser()?.id ? entry : undefined;
}

export function rememberChat(entry: OpenedChat): void {
  const owner = getUser()?.id;
  if (owner) store(entry, owner);
}

/** This tab changed the chat on the server: the copy follows with `update` or goes, and an answer still on its way is out of date. */
export function chatChanged(id: string, update?: (entry: OpenedChat) => OpenedChat): void {
  changes.set(id, (changes.get(id) ?? 0) + 1);
  const entry = opened.get(id);
  if (entry && update) store(update(entry), entry.owner);
  else opened.delete(id);
}

/** Messages that didn't change stay the same array, so the screen isn't drawn again. */
export async function refreshChat(id: string, load: () => Promise<OpenedChat>): Promise<OpenedChat> {
  for (;;) {
    const before = { generation, changes: changes.get(id) };
    const loaded = await load();
    if (generation !== before.generation) return loaded;
    if (changes.get(id) !== before.changes) continue;
    const known = openedChat(id);
    const entry = known && sameMessages(known.messages, loaded.messages) ? { chat: loaded.chat, messages: known.messages } : loaded;
    rememberChat(entry);
    return entry;
  }
}
