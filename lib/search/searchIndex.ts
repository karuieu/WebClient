// Search index of message text, plus the latest version of each chat file for the Artifacts page. Plaintext lives in memory
// only; IndexedDB holds the same data sealed with the user's AES key. Signing out deletes the database.

import { readChatMessages, type Chat, type Message } from "@/lib/chat/chat";
import { latestChatFiles, type LatestChatFile } from "@/lib/artifacts/chatFiles";
import { visibleMessages } from "@/lib/messages/conversation";
import { decryptMessage, encryptMessage } from "@/lib/account/crypto";
import { ensureAesKey, onSessionCleared } from "@/lib/account/session";
import { fold, matchesAll, messageSearchText } from "@/lib/search/searchText";

export type IndexedMessage = { id: string; role: "user" | "assistant"; text: string; folded: string };
export type IndexProgress = { done: number; total: number; paused: boolean };
export type IndexState = {
  progress: IndexProgress | null;
  searchMessages: (terms: string[], chatIds: string[], perChat?: number, maxChats?: number) => MessageGroup[];
  indexedArtifacts: () => IndexedArtifact[] | null;
};

type IndexedChat = { updatedAt: string; messages: IndexedMessage[]; files: LatestChatFile[] };
type StoredChat = { updatedAt: string; sealed: string };
type StoredMessage = Pick<IndexedMessage, "id" | "role" | "text">;
type SealedChat = { messages: StoredMessage[]; files: LatestChatFile[] };

const DB_NAME = "karui-search";
const STORE = "chats";
const BATCH = 50;

const index = new Map<string, IndexedChat>();
let loaded = false;
let running = false;
let queued: Chat[] | null = null;
// Bumped on sign-out so a sync still in flight can't write into the next session.
let generation = 0;

let state = snapshot(null);
const listeners = new Set<() => void>();

function snapshot(progress: IndexProgress | null): IndexState {
  const entries = new Map(index);
  const ready = loaded;
  return {
    progress,
    searchMessages: (terms, chatIds, perChat, maxChats) => searchMessages(entries, terms, chatIds, perChat, maxChats),
    indexedArtifacts: () => ready ? indexedArtifacts(entries) : null,
  };
}

function emit(progress: IndexProgress | null): void {
  state = snapshot(progress);
  listeners.forEach((l) => l());
}

export function subscribeSearchIndex(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSearchIndexState(): IndexState {
  return state;
}

const hasDB = (): boolean => typeof indexedDB !== "undefined";

function openDB(): Promise<IDBDatabase> | null {
  if (!hasDB()) return null;
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore(mode: IDBTransactionMode, run: (store: IDBObjectStore) => void): Promise<void> {
  const db = await openDB();
  if (!db) return;
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      run(tx.objectStore(STORE));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function readStored(): Promise<Map<string, StoredChat>> {
  const out = new Map<string, StoredChat>();
  await withStore("readonly", (store) => {
    const req = store.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      out.set(String(cursor.key), cursor.value as StoredChat);
      cursor.continue();
    };
  });
  return out;
}

function isStoredMessage(v: unknown): v is StoredMessage {
  if (!v || typeof v !== "object") return false;
  const m = v as Record<string, unknown>;
  return typeof m.id === "string" && (m.role === "user" || m.role === "assistant") && typeof m.text === "string";
}

function isStoredFile(v: unknown): v is LatestChatFile {
  if (!v || typeof v !== "object") return false;
  const f = v as Record<string, unknown>;
  return (
    ["path", "title", "content", "messageId", "savedAt"].every((k) => typeof f[k] === "string") &&
    (f.type === "markdown" || f.type === "html" || f.type === "code" || f.type === "slides") &&
    typeof f.version === "number" &&
    typeof f.block === "number"
  );
}

// Records from before files were indexed are a bare array: they count as broken and the chat is read again.
function isSealedChat(v: unknown): v is SealedChat {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const c = v as Record<string, unknown>;
  return Array.isArray(c.messages) && c.messages.every(isStoredMessage) && Array.isArray(c.files) && c.files.every(isStoredFile);
}

function indexed(messages: StoredMessage[]): IndexedMessage[] {
  return messages.map((m) => ({ ...m, folded: fold(m.text) }));
}

async function loadStored(key: CryptoKey): Promise<void> {
  const stored = await readStored().catch(() => new Map<string, StoredChat>());
  const broken: string[] = [];
  await Promise.all(
    [...stored].map(async ([id, record]) => {
      try {
        const parsed: unknown = JSON.parse(await decryptMessage(key, record.sealed));
        if (!isSealedChat(parsed)) throw new Error("bad record");
        index.set(id, { updatedAt: record.updatedAt, messages: indexed(parsed.messages), files: parsed.files });
      } catch {
        broken.push(id);
      }
    }),
  );
  if (broken.length) await withStore("readwrite", (store) => broken.forEach((id) => store.delete(id))).catch(() => {});
}

async function save(key: CryptoKey, entries: [string, IndexedChat][]): Promise<void> {
  if (!hasDB()) return;
  const records = await Promise.all(
    entries.map(async ([id, chat]) => {
      const plain: SealedChat = { messages: chat.messages.map(({ id, role, text }) => ({ id, role, text })), files: chat.files };
      return [id, { updatedAt: chat.updatedAt, sealed: await encryptMessage(key, JSON.stringify(plain)) }] as const;
    }),
  );
  await withStore("readwrite", (store) => records.forEach(([id, record]) => store.put(record, id)));
}

const stamp = (c: Chat): string => c.updated_at ?? c.created_at;

export async function syncSearchIndex(chats: Chat[]): Promise<void> {
  if (running) {
    queued = chats;
    return;
  }
  running = true;
  try {
    await run(chats);
  } finally {
    running = false;
  }
  const next = queued;
  queued = null;
  if (next) await syncSearchIndex(next);
}

async function run(chats: Chat[]): Promise<void> {
  const gen = generation;
  const key = await ensureAesKey();
  if (!key || gen !== generation) return;
  if (!loaded) {
    await loadStored(key);
    if (gen !== generation) return;
    loaded = true;
  }

  const live = new Set(chats.map((c) => c.id));
  const gone = [...index.keys()].filter((id) => !live.has(id));
  gone.forEach((id) => index.delete(id));
  if (gone.length) void withStore("readwrite", (store) => gone.forEach((id) => store.delete(id))).catch(() => {});

  const stale = chats.filter((c) => index.get(c.id)?.updatedAt !== stamp(c));
  const total = chats.length;
  let done = total - stale.length;
  if (!stale.length) {
    emit(null);
    return;
  }
  emit({ done, total, paused: false });

  for (let i = 0; i < stale.length; i += BATCH) {
    const batch = stale.slice(i, i + BATCH);
    let fetched: Map<string, Message[]>;
    try {
      fetched = await readChatMessages(batch.map((c) => c.id));
    } catch {
      if (gen === generation) emit({ done, total, paused: true });
      return;
    }
    if (gen !== generation) return;

    const fresh: [string, IndexedChat][] = [];
    for (const c of batch) {
      const messages = fetched.get(c.id);
      if (!messages) {
        index.delete(c.id);
        continue;
      }
      const shown = visibleMessages(messages, {}).filter((m) => !m.decryptionFailed);
      const entry: IndexedChat = {
        updatedAt: stamp(c),
        messages: indexed(shown.map((m) => ({ id: m.id, role: m.role, text: messageSearchText(m.role, m.content) })).filter((m) => m.text)),
        files: latestChatFiles(shown),
      };
      index.set(c.id, entry);
      fresh.push([c.id, entry]);
    }
    void save(key, fresh).catch(() => {});
    done += batch.length;
    emit({ done, total, paused: false });
  }
  emit(null);
}

export type MessageGroup = { chatId: string; hits: IndexedMessage[]; more: number };

function searchMessages(entries: ReadonlyMap<string, IndexedChat>, terms: string[], chatIds: string[], perChat = 3, maxChats = 30): MessageGroup[] {
  const groups: MessageGroup[] = [];
  if (!terms.length) return groups;
  for (const chatId of chatIds) {
    const chat = entries.get(chatId);
    if (!chat) continue;
    const hits = chat.messages.filter((m) => matchesAll(m.folded, terms));
    if (!hits.length) continue;
    groups.push({ chatId, hits: hits.slice(0, perChat), more: hits.length - Math.min(hits.length, perChat) });
    if (groups.length === maxChats) break;
  }
  return groups;
}

export type IndexedArtifact = LatestChatFile & { chatId: string };

function indexedArtifacts(entries: ReadonlyMap<string, IndexedChat>): IndexedArtifact[] {
  return [...entries]
    .flatMap(([chatId, chat]) => chat.files.map((f) => ({ ...f, chatId })))
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

onSessionCleared(() => {
  generation++;
  index.clear();
  loaded = false;
  queued = null;
  emit(null);
  if (hasDB()) indexedDB.deleteDatabase(DB_NAME);
});
