import { toHex } from "@/lib/enclave/hex";
import { encryptField, fieldAad, messageAad } from "@/lib/account/crypto";
import { getUser, requireAesKey } from "@/lib/account/session";
import { backgroundJob } from "@/lib/chat/backgroundJob";
import { clipTitle } from "@/lib/chat/chatTitle";
import { type ImportedConversation, parseConversation } from "@/lib/chat/importedConversation";
import type { apiJSON } from "@/lib/core/api";
import { breather } from "@/lib/core/breather";
import { statusOf } from "@/lib/core/errors";
import { chatsChanged } from "@/lib/core/events";
import { isFields, parseJSON } from "@/lib/core/json";
import { jsonItems } from "@/lib/core/jsonItems";
import { patientJSON } from "@/lib/core/patientJSON";
import { readZip } from "@/lib/core/zip";
import { packMessageContent } from "@/lib/messages/vision";

export type SkipReason = "unreadable" | "empty" | "tooLarge";

export type ImportProgress = {
  /** How much of the file is read. */
  percent: number;
  imported: number;
  alreadyHere: number;
  skipped: Record<SkipReason, number>;
};

export const chatImport = backgroundJob<ImportProgress>();

const NO_CHATS =
  "There are no chats in this file. Choose the ZIP from ChatGPT, or conversations-000.zip from Claude.";

const TITLE_CHARS = 200;

// The server takes up to 100 chats, 20,000 messages and 48 MB in one request.
const BATCH = { chats: 100, messages: 5_000, characters: 4_000_000 };
const MAX_CHAT = { messages: 20_000, characters: 40_000_000 };

type SealedChat = {
  id: string;
  encrypted_title: string;
  created_at: string;
  updated_at: string;
  messages: { id: string; role: "user" | "assistant"; encrypted_content: string; created_at: string }[];
};

type JsonFile = { size: number; open: () => Promise<ReadableStream<Uint8Array>> };

const isConversations = (name: string): boolean => /(^|\/)conversations(-\d+)?\.json$/i.test(name);

// A copy requested through OpenAI's privacy portal is a ZIP of ZIPs.
async function jsonFilesIn(zip: Blob, nested = false): Promise<JsonFile[]> {
  const entries = await readZip(zip);
  const found = entries
    .filter((entry) => isConversations(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  if (found.length > 0 || nested) return found;
  const inner: JsonFile[] = [];
  for (const entry of entries) {
    if (!/(^|\/)conversations[^/]*\.zip$/i.test(entry.name)) continue;
    inner.push(...await jsonFilesIn(await new Response(await entry.open()).blob(), true));
  }
  return inner;
}

async function conversationFiles(files: File[]): Promise<JsonFile[]> {
  const found: JsonFile[] = [];
  for (const file of files) {
    if (/\.json$/i.test(file.name)) found.push({ size: file.size, open: async () => file.stream() });
    else found.push(...await jsonFilesIn(file));
  }
  return found;
}

// The same conversation gets the same id in every import, which is how the server knows it is already there.
async function chatIdFor(owner: string, { source, id }: ImportedConversation): Promise<string> {
  const name = new TextEncoder().encode(["karui/import/v1", owner, source, id].join("|"));
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", name)).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = toHex(bytes);
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

// The server orders messages by time alone, so each needs one of its own, before the next and not in the future.
function timesOf({ turns, createdAt, updatedAt }: ImportedConversation): number[] {
  const times: number[] = [];
  let latest = Date.now();
  for (let i = turns.length - 1; i >= 0; i--) {
    times[i] = Math.min(latest, turns[i].at ?? updatedAt ?? createdAt ?? latest);
    latest = times[i] - 1;
  }
  return times;
}

async function seal(key: CryptoKey, id: string, chat: ImportedConversation): Promise<SealedChat> {
  const times = timesOf(chat);
  const firstText = chat.turns.find((turn) => turn.text)?.text ?? chat.turns[0].files[0].name;
  const title = Array.from(chat.title).slice(0, TITLE_CHARS).join("") || clipTitle(firstText);
  return {
    id,
    encrypted_title: await encryptField(key, title, fieldAad("chat-title", id)),
    created_at: new Date(Math.min(chat.createdAt ?? times[0], times[0])).toISOString(),
    updated_at: new Date(times[times.length - 1]).toISOString(),
    messages: await Promise.all(chat.turns.map(async ({ role, text, files }, i) => {
      const messageId = crypto.randomUUID();
      const content = role === "user" ? packMessageContent(text, [], files) : text;
      return {
        id: messageId,
        role,
        encrypted_content: await encryptField(key, content, messageAad(id, messageId, role)),
        created_at: new Date(times[i]).toISOString(),
      };
    })),
  };
}

async function sendBatch(request: typeof apiJSON, chats: SealedChat[]): Promise<number> {
  try {
    const { imported } = await request<{ imported: string[] }>("/api/chats/import", {
      method: "POST",
      body: JSON.stringify({ chats }),
    });
    return imported.length;
  } catch (error) {
    if (statusOf(error) !== 507) throw error;
    throw new Error("Your storage is full. Delete some chats or files, then import the same file again.", {
      cause: error,
    });
  }
}

const charactersOf = (chat: SealedChat): number =>
  chat.messages.reduce((sum, message) => sum + message.encrypted_content.length, chat.encrypted_title.length);

async function importFiles(
  files: File[],
  signal: AbortSignal,
  report: (progress: ImportProgress) => void,
): Promise<void> {
  const owner = getUser()?.id;
  const key = await requireAesKey();
  if (!owner) throw new Error("Sign in again to import chats.");
  const request = patientJSON(signal);
  const breathe = breather();
  const sources = await conversationFiles(files);
  const total = sources.reduce((sum, source) => sum + source.size, 0);
  const here = new Set((await request<{ id: string }[]>("/api/chats")).map((chat) => chat.id));

  let bytesRead = 0;
  let percent = 0;
  let imported = 0;
  let alreadyHere = 0;
  let found = 0;
  const skipped: ImportProgress["skipped"] = { unreadable: 0, empty: 0, tooLarge: 0 };
  const show = (): void => report({ percent, imported, alreadyHere, skipped: { ...skipped } });

  let batch: SealedChat[] = [];
  let characters = 0;
  let messages = 0;
  const send = async (): Promise<void> => {
    if (batch.length === 0) return;
    // Another tab may have signed in to another account, which could never open these chats.
    if (getUser()?.id !== owner) throw new Error("You signed in to another account, so the import stopped.");
    const sending = batch;
    batch = [];
    characters = 0;
    messages = 0;
    const added = await sendBatch(request, sending);
    imported += added;
    alreadyHere += sending.length - added;
    show();
  };

  const take = async (text: string | null): Promise<void> => {
    found++;
    const raw = text === null ? null : parseJSON(text);
    const chat = isFields(raw) ? parseConversation(raw) : null;
    if (!chat) {
      skipped.unreadable++;
      return;
    }
    if (chat.turns.length === 0) {
      skipped.empty++;
      return;
    }
    const id = await chatIdFor(owner, chat);
    if (here.has(id)) {
      alreadyHere++;
      return;
    }
    here.add(id);
    const sealed = chat.turns.length > MAX_CHAT.messages ? null : await seal(key, id, chat);
    const size = sealed ? charactersOf(sealed) : 0;
    if (!sealed || size > MAX_CHAT.characters) {
      skipped.tooLarge++;
      return;
    }
    const full = batch.length >= BATCH.chats ||
      characters + size > BATCH.characters ||
      messages + sealed.messages.length > BATCH.messages;
    if (full) await send();
    batch.push(sealed);
    characters += size;
    messages += sealed.messages.length;
  };

  try {
    for (const source of sources) {
      const items = jsonItems(await source.open(), (bytes) => {
        bytesRead += bytes;
        const nowRead = Math.min(100, Math.floor((bytesRead / total) * 100));
        if (nowRead === percent) return;
        percent = nowRead;
        show();
      });
      for await (const item of items) {
        if (signal.aborted) return;
        await take(item);
        await breathe();
      }
    }
    if (found === 0) throw new Error(NO_CHATS);
    await send();
  } catch (error) {
    // The chats read before the file broke off are good. After a failed request there are none waiting.
    await send();
    throw error;
  } finally {
    show();
    if (imported > 0) chatsChanged.emit();
  }
}

export function startChatImport(files: File[]): Promise<void> {
  const nothingYet = { percent: 0, imported: 0, alreadyHere: 0, skipped: { unreadable: 0, empty: 0, tooLarge: 0 } };
  return chatImport.start(nothingYet, (signal, report) => importFiles(files, signal, report));
}
