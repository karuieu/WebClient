import { accountSettingKey, getUser, requireAesKey } from "@/lib/account/session";
import { decryptField, encryptField, fieldAad, type FieldKind, messageAad } from "@/lib/account/crypto";
import { parseMessageContent } from "@/lib/messages/vision";
import {
  MEMORY_TRANSCRIPT_MAX_CHARS,
  type MemoryFlag,
  type MemoryOperation,
  organizeMemoryE2E,
  organizeProjectMemoryE2E,
  rewriteMemoryE2E,
} from "@/lib/chat/helperPhases";
import { type RawMessage, readMessageRows } from "@/lib/chat/messageRows";
import { visibleMessages } from "@/lib/messages/conversation";
import { annotateMemoryWrites, memoryWriteBlocks } from "@/lib/messages/memoryWrite";
import { isUnverifiedAnswer } from "@/lib/messages/messageBlocks";
import { removeBlocks, stripReasoning, UI_STEP_TAGS } from "@/lib/messages/blocks";
import { apiJSON } from "@/lib/core/api";
import { chatsChanged, memoryChanged } from "@/lib/core/events";
import { HELPER_PROVIDER } from "@/lib/models/providers";
import {
  createProjectMemoryFile,
  deleteProjectMemoryFile,
  getProject,
  listProjectMemory,
  type ProjectMemoryFile,
  type ProjectSettings,
  updateProjectMemoryFile,
} from "@/lib/projects/projects";

// This module must not import ./chat (chat.ts imports it).
export interface MemorySettings {
  enabled: boolean;
  flagsPerPass: number;
  liveWrites: boolean;
}

export const DEFAULT_MEMORY_SETTINGS: MemorySettings = {
  enabled: false,
  flagsPerPass: 3,
  liveWrites: true,
};

const SETTINGS_KEY = "karui_memory_settings";

function normalizeSettings(raw: unknown): MemorySettings {
  const settings = { ...DEFAULT_MEMORY_SETTINGS };
  if (raw && typeof raw === "object") {
    const partial = raw as Partial<MemorySettings>;
    if (typeof partial.enabled === "boolean") settings.enabled = partial.enabled;
    if (typeof partial.flagsPerPass === "number" && Number.isFinite(partial.flagsPerPass)) {
      settings.flagsPerPass = Math.min(20, Math.max(1, Math.round(partial.flagsPerPass)));
    }
    if (typeof partial.liveWrites === "boolean") settings.liveWrites = partial.liveWrites;
  }
  return settings;
}

export function getMemorySettings(): MemorySettings {
  if (typeof window === "undefined") return { ...DEFAULT_MEMORY_SETTINGS };
  try {
    const raw = window.localStorage.getItem(accountSettingKey(SETTINGS_KEY));
    return normalizeSettings(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_MEMORY_SETTINGS };
  }
}

export function setMemorySettings(patch: Partial<MemorySettings>): MemorySettings {
  const next = normalizeSettings({ ...getMemorySettings(), ...patch });
  try {
    window.localStorage.setItem(accountSettingKey(SETTINGS_KEY), JSON.stringify(next));
  } catch {}
  return next;
}

interface MemoryFile {
  id: string;
  categoryId: string;
  name: string;
  description: string;
  content: string;
  updatedAt: string;
  undecryptable?: boolean;
}

export interface MemoryCategory {
  id: string;
  name: string;
  updatedAt: string;
  files: MemoryFile[];
  undecryptable?: boolean;
}

interface RawFile {
  id: string;
  category_id: string;
  encrypted_name: string;
  encrypted_description: string;
  encrypted_content: string;
  created_at: string;
  updated_at: string;
}

interface RawCategory {
  id: string;
  encrypted_name: string;
  created_at: string;
  updated_at: string;
  files: RawFile[];
}

async function decryptFile(key: CryptoKey, raw: RawFile): Promise<MemoryFile> {
  let undecryptable = false;
  const open = (cipher: string | null | undefined, kind: FieldKind): Promise<string> => {
    if (!cipher) return Promise.resolve("");
    return decryptField(key, cipher, fieldAad(kind, raw.id)).catch(() => {
      undecryptable = true;
      return "";
    });
  };
  const [name, description, content] = await Promise.all([
    open(raw.encrypted_name, "memory-file-name"),
    open(raw.encrypted_description, "memory-file-description"),
    open(raw.encrypted_content, "memory-file-content"),
  ]);
  const file: MemoryFile = {
    id: raw.id,
    categoryId: raw.category_id,
    name,
    description,
    content,
    updatedAt: raw.updated_at,
  };
  if (undecryptable) file.undecryptable = true;
  return file;
}

async function decryptCategory(key: CryptoKey, raw: RawCategory): Promise<MemoryCategory> {
  let undecryptable = false;
  const name = await decryptField(key, raw.encrypted_name, fieldAad("memory-category", raw.id)).catch(() => {
    undecryptable = true;
    return "";
  });
  const files = await Promise.all((raw.files ?? []).map((f) => decryptFile(key, f)));
  const category: MemoryCategory = { id: raw.id, name, updatedAt: raw.updated_at, files };
  if (undecryptable) category.undecryptable = true;
  return category;
}

// Concurrent callers on a fresh account would each seed a default 'You' category. One in-flight fetch is
// shared so only one seeds it; the server cannot dedupe, since names are encrypted.
let inFlightTree: Promise<MemoryCategory[]> | null = null;

export function getMemoryTree(): Promise<MemoryCategory[]> {
  if (inFlightTree) return inFlightTree;

  inFlightTree = fetchMemoryTree().finally(() => {
    inFlightTree = null;
  });
  return inFlightTree;
}

async function readMemoryTree(): Promise<MemoryCategory[]> {
  const key = await requireAesKey();
  const raw = await apiJSON<RawCategory[]>("/api/memory/tree", { method: "GET" });
  return Promise.all(raw.map((c) => decryptCategory(key, c)));
}

const isYou = (c: MemoryCategory) => c.name.trim().toLowerCase() === "you";

function lacksYou(tree: MemoryCategory[]): boolean {
  return tree.length === 0 || (tree.some((c) => c.undecryptable) && !tree.some(isYou));
}

async function fetchMemoryTree(): Promise<MemoryCategory[]> {
  const tree = await readMemoryTree();
  if (!lacksYou(tree)) return tree;
  const category = await createMemoryCategory("You");
  const file = await createMemoryFile(category.id, "Profile", "Who the user is", "");
  return [...tree, { ...category, files: [file] }];
}

export async function createMemoryCategory(name: string): Promise<MemoryCategory> {
  const key = await requireAesKey();
  const id = crypto.randomUUID();
  const encrypted_name = await encryptField(key, name, fieldAad("memory-category", id));
  const raw = await apiJSON<RawCategory>("/api/memory/categories", {
    method: "POST",
    body: JSON.stringify({ id, encrypted_name }),
  });
  memoryChanged.emit();
  return { id: raw.id, name, updatedAt: raw.updated_at, files: [] };
}

export async function renameMemoryCategory(categoryId: string, name: string): Promise<MemoryCategory> {
  const key = await requireAesKey();
  const encrypted_name = await encryptField(key, name, fieldAad("memory-category", categoryId));
  const raw = await apiJSON<RawCategory>(`/api/memory/categories/${categoryId}`, {
    method: "PATCH",
    body: JSON.stringify({ encrypted_name }),
  });
  memoryChanged.emit();
  return { id: raw.id, name, updatedAt: raw.updated_at, files: [] };
}

export async function deleteMemoryCategory(categoryId: string): Promise<void> {
  await apiJSON<void>(`/api/memory/categories/${categoryId}`, { method: "DELETE" });
  memoryChanged.emit();
}

async function encryptFileFields(
  key: CryptoKey,
  fileId: string,
  name: string,
  description: string,
  content: string,
) {
  const [encrypted_name, encrypted_description, encrypted_content] = await Promise.all([
    encryptField(key, name, fieldAad("memory-file-name", fileId)),
    encryptField(key, description, fieldAad("memory-file-description", fileId)),
    encryptField(key, content, fieldAad("memory-file-content", fileId)),
  ]);
  return { encrypted_name, encrypted_description, encrypted_content };
}

export async function createMemoryFile(
  categoryId: string,
  name: string,
  description: string,
  content: string,
): Promise<MemoryFile> {
  const key = await requireAesKey();
  const id = crypto.randomUUID();
  const raw = await apiJSON<RawFile>(`/api/memory/categories/${categoryId}/files`, {
    method: "POST",
    body: JSON.stringify({ id, ...(await encryptFileFields(key, id, name, description, content)) }),
  });
  memoryChanged.emit();
  return { id: raw.id, categoryId, name, description, content, updatedAt: raw.updated_at };
}

// Passed back verbatim: a Date would drop microseconds and never match. A write over a newer version is
// refused with 409.
export async function updateMemoryFile(
  fileId: string,
  name: string,
  description: string,
  content: string,
  expectedUpdatedAt?: string,
): Promise<MemoryFile> {
  const key = await requireAesKey();
  const raw = await apiJSON<RawFile>(`/api/memory/files/${fileId}`, {
    method: "PATCH",
    body: JSON.stringify({
      ...(await encryptFileFields(key, fileId, name, description, content)),
      ...(expectedUpdatedAt ? { expected_updated_at: expectedUpdatedAt } : {}),
    }),
  });
  memoryChanged.emit();
  return { id: raw.id, categoryId: raw.category_id, name, description, content, updatedAt: raw.updated_at };
}

export async function deleteMemoryFile(fileId: string): Promise<void> {
  await apiJSON<void>(`/api/memory/files/${fileId}`, { method: "DELETE" });
  memoryChanged.emit();
}

interface PendingMemoryChat {
  chat_id: string;
  in_project: boolean;
  project_id?: string;
  unprocessed_user_messages: number;
  processed_at?: string;
  first_unprocessed_at: string;
}

async function getPendingMemoryChats(): Promise<PendingMemoryChat[]> {
  return apiJSON<PendingMemoryChat[]>("/api/memory/pending", { method: "GET" });
}

export interface MemoryFileForChat {
  id: string;
  category: string;
  name: string;
  description: string;
  content: string;
  updatedAt: string;
  readOnly?: boolean;
}

/** Decrypted memory files as the index; files reach the prompt only in the enclave. Waits for allowed. */
export async function getMemoryFilesForChat(allowed: Promise<boolean>): Promise<MemoryFileForChat[]> {
  if (!getMemorySettings().enabled) return [];
  const reading = readMemoryTree();
  reading.catch(() => {});
  try {
    if (!(await allowed)) return [];
    const read = await reading;
    const tree = lacksYou(read) ? await getMemoryTree() : read;
    return tree.flatMap((c) =>
      c.files.map((f) => ({
        id: f.id,
        category: c.name,
        name: f.name,
        description: f.description,
        content: f.content,
        updatedAt: f.updatedAt,
      }))
    );
  } catch {
    return [];
  }
}

// Found by name. Returns nothing when memory is off, so a project never reads what the user switched off.
export async function getYouFilesForProject(): Promise<MemoryFileForChat[]> {
  if (!getMemorySettings().enabled) return [];
  try {
    const you = (await getMemoryTree()).find(isYou);
    return (you?.files ?? []).map((f) => ({
      id: f.id,
      category: "You",
      name: f.name,
      description: f.description,
      content: f.content,
      updatedAt: f.updatedAt,
    }));
  } catch {
    return [];
  }
}

export async function hasYouFolder(): Promise<boolean> {
  try {
    return (await getMemoryTree()).some(isYou);
  } catch {
    return false;
  }
}

export async function copyYouIntoProject(
  projectId: string,
  settings: ProjectSettings,
): Promise<Pick<ProjectSettings, "youCopyIds" | "youCopiedAt">> {
  const tree = await getMemoryTree();
  const you = tree.find(isYou);
  if (!you) throw new Error("There's no “You” folder in your memory.");
  for (const id of settings.youCopyIds) await deleteProjectMemoryFile(projectId, id).catch(() => {});
  const copies: ProjectMemoryFile[] = [];
  for (const f of you.files) {
    copies.push(await createProjectMemoryFile(projectId, f.name, f.description, f.content));
  }
  return { youCopyIds: copies.map((c) => c.id), youCopiedAt: new Date().toISOString() };
}

interface MemoryRefreshProgress {
  batch: number;
  totalBatches: number;
}

interface RawChatRow {
  id: string;
  encrypted_title: string;
}

interface Turn {
  role: "user" | "assistant";
  content: string;
  at: string;
}

export interface ChatBlock {
  chatId: string;
  title: string;
  turns: Turn[];
  through: string;
}

const TRANSCRIPT_MESSAGE_MAX_CHARS = 2000;

export function stripAssistantBlocks(content: string): string {
  return stripReasoning(removeBlocks(annotateMemoryWrites(content), [...UI_STEP_TAGS, "vision"]))
    .replace(/<skill\b[^>]*?name="([^"]*)"[^>]*>[\s\S]*?(<\/skill>|$)/g, "[Skill drafted: $1]")
    .trim();
}

function clip(text: string): string {
  if (text.length <= TRANSCRIPT_MESSAGE_MAX_CHARS) return text;
  return text.slice(0, TRANSCRIPT_MESSAGE_MAX_CHARS) + " […]";
}

const TRANSCRIPT_ENTRY_OVERHEAD_CHARS = 16;

function turnChars(turn: Turn): number {
  return clip(turn.content).length + TRANSCRIPT_ENTRY_OVERHEAD_CHARS;
}

function headerChars(block: ChatBlock): number {
  return block.title.length + TRANSCRIPT_ENTRY_OVERHEAD_CHARS;
}

function splitBlock(block: ChatBlock): ChatBlock[] {
  const out: ChatBlock[] = [];
  const header = headerChars(block);
  let turns: Turn[] = [];
  let size = header;
  const flush = () => {
    if (turns.length === 0) return;
    out.push({ ...block, turns, through: turns[turns.length - 1].at });
    turns = [];
    size = header;
  };
  for (const turn of block.turns) {
    const chars = turnChars(turn);
    if (size + chars > MEMORY_TRANSCRIPT_MAX_CHARS) flush();
    turns.push(turn);
    size += chars;
  }
  flush();
  return out;
}

function buildTranscript(blocks: ChatBlock[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    const lines = [`### Chat ${block.chatId}: ${block.title || "(untitled)"}`];
    for (const turn of block.turns) {
      lines.push(`[${turn.role}]: ${clip(turn.content)}`);
    }
    parts.push(lines.join("\n"));
  }
  return parts.join("\n\n");
}

export function buildBatches(blocks: ChatBlock[]): ChatBlock[][] {
  const batches: ChatBlock[][] = [];
  let current: ChatBlock[] = [];
  let size = 0;
  for (const block of blocks.flatMap(splitBlock)) {
    const blockSize = block.turns.reduce((n, t) => n + turnChars(t), headerChars(block));
    if (current.length > 0 && size + blockSize > MEMORY_TRANSCRIPT_MAX_CHARS) {
      batches.push(current);
      current = [];
      size = 0;
    }
    current.push(block);
    size += blockSize;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

let refreshRunning = false;
const runningListeners = new Set<() => void>();

function setRefreshRunning(running: boolean): void {
  refreshRunning = running;
  runningListeners.forEach((listener) => listener());
}

export function onMemoryRefreshRunning(listener: () => void): () => void {
  runningListeners.add(listener);
  return () => runningListeners.delete(listener);
}

async function withMemoryRefreshLock<T>(refresh: () => Promise<T>): Promise<T> {
  const userId = getUser()?.id;
  if (!userId) throw new Error("No active session. Please sign in again.");
  if (typeof navigator === "undefined" || !navigator.locks) {
    throw new Error("Memory refresh requires a browser with Web Locks support.");
  }
  return navigator.locks.request(`karui-memory-refresh:${userId}`, async () => {
    if (getUser()?.id !== userId) throw new Error("Your session changed while waiting to refresh memory.");
    return refresh();
  });
}

export function isMemoryRefreshRunning(): boolean {
  return refreshRunning;
}

export interface LiveMemoryEdit {
  fileId: string;
  name: string;
  description: string;
  content: string;
  updatedAt?: string;
}

// Returns false when nothing is saved, including while the organising pass runs: that pass rewrites files
// from the tree it fetched and would overwrite the edit silently.
export async function applyLiveMemoryEdit(edit: LiveMemoryEdit): Promise<boolean> {
  if (refreshRunning) return false;
  try {
    await updateMemoryFile(edit.fileId, edit.name, edit.description, edit.content, edit.updatedAt);
    return true;
  } catch {
    return false;
  }
}

export function applyProjectMemoryEdit(projectId: string): (edit: LiveMemoryEdit) => Promise<boolean> {
  return async (edit) => {
    if (refreshRunning) return false;
    try {
      await updateProjectMemoryFile(
        projectId,
        edit.fileId,
        edit.name,
        edit.description,
        edit.content,
        edit.updatedAt,
      );
      return true;
    } catch {
      return false;
    }
  };
}

async function applyOperation(tree: MemoryCategory[], op: MemoryOperation): Promise<void> {
  if (op.action === "create_file") {
    const categoryName = (op.category ?? "").trim();
    const fileName = (op.file_name ?? "").trim();
    if (!categoryName || !fileName) return;

    let category = tree.find((c) => c.name.trim().toLowerCase() === categoryName.toLowerCase());
    if (!category) {
      category = await createMemoryCategory(categoryName);
      tree.push(category);
    }
    const file = await createMemoryFile(category.id, fileName, op.description, op.content);
    category.files.push(file);
  } else if (op.action === "update_file") {
    const fileId = (op.file_id ?? "").trim();
    if (!fileId) return;
    const file = tree.flatMap((c) => c.files).find((f) => f.id === fileId);
    if (!file) return;
    const updated = await updateMemoryFile(
      file.id,
      op.file_name?.trim() || file.name,
      op.description,
      op.content,
      file.updatedAt,
    );
    Object.assign(file, updated);
  }
}

async function chatBlocks(key: CryptoKey, pending: PendingMemoryChat[]): Promise<ChatBlock[]> {
  const rawChats = await apiJSON<RawChatRow[]>("/api/chats", { method: "GET" });
  const titles = new Map<string, string>();
  await Promise.all(
    rawChats.map(async (c) => {
      try {
        titles.set(c.id, await decryptField(key, c.encrypted_title, fieldAad("chat-title", c.id)));
      } catch {
        titles.set(c.id, "");
      }
    }),
  );

  const blocks: ChatBlock[] = [];
  for (const chat of await readFreshTurns(key, pending)) {
    const turns = chat.turns
      .map((t) => (t.role === "assistant" ? { ...t, content: stripAssistantBlocks(t.content) } : t))
      .filter((t) => t.content.trim());
    if (!turns.some((t) => t.role === "user")) continue;
    blocks.push({ chatId: chat.chatId, title: titles.get(chat.chatId) ?? "", turns, through: chat.through });
  }
  return blocks;
}

interface ReadChat {
  chatId: string;
  turns: Turn[];
  through: string;
}

// Answers keep their blocks. An answer that couldn't be verified is left out, and so are its flags.
async function readFreshTurns(key: CryptoKey, pending: PendingMemoryChat[]): Promise<ReadChat[]> {
  const messages = await readMessageRows(pending.map((chat) => chat.chat_id));
  const chats: ReadChat[] = [];
  for (const pendingChat of pending) {
    const rawMessages = messages.get(pendingChat.chat_id) ?? [];
    const cursor = pendingChat.processed_at ? new Date(pendingChat.processed_at).getTime() : 0;
    const isFresh = (m: RawMessage) => new Date(m.created_at).getTime() > cursor;
    const fresh = rawMessages.filter(isFresh);
    if (fresh.length === 0) continue;

    const turns: Turn[] = [];
    for (const message of visibleMessages(rawMessages, {}).filter(isFresh)) {
      let content = "";
      try {
        content = await decryptField(
          key,
          message.encrypted_content,
          messageAad(pendingChat.chat_id, message.id, message.role),
        );
      } catch {
        continue;
      }
      if (message.role === "assistant") {
        if (isUnverifiedAnswer(content)) continue;
      } else {
        const parsed = parseMessageContent(content);
        content = parsed.text;
        if (parsed.images.length > 0) content += `\n[attached ${parsed.images.length} image(s)]`;
        if (parsed.files.length > 0) content += `\n[attached ${parsed.files.length} file(s)]`;
      }
      turns.push({ role: message.role, content, at: message.created_at });
    }
    chats.push({ chatId: pendingChat.chat_id, turns, through: fresh[fresh.length - 1].created_at });
  }
  return chats;
}

interface ChatFlags {
  chatId: string;
  through: string;
  flags: MemoryFlag[];
}

function flagsIn(turns: Turn[]): MemoryFlag[] {
  const flags: MemoryFlag[] = [];
  let said = "";
  for (const turn of turns) {
    if (turn.role === "user") {
      said = turn.content;
      continue;
    }
    for (const block of memoryWriteBlocks(turn.content)) {
      if (block.action !== "proposal") continue;
      flags.push({
        fact: block.text,
        suggestedFile: block.file
          ? `${block.category ?? "?"} / ${block.file}`
          : null,
        said,
      });
    }
  }
  return flags;
}

async function chatFlags(key: CryptoKey, pending: PendingMemoryChat[]): Promise<ChatFlags[]> {
  return (await readFreshTurns(key, pending)).map((chat) => ({
    chatId: chat.chatId,
    through: chat.through,
    flags: flagsIn(chat.turns),
  }));
}

const countFlags = (chats: ChatFlags[]): number => chats.reduce((n, chat) => n + chat.flags.length, 0);

export async function countPendingMemoryFlags(): Promise<number> {
  const pending = (await getPendingMemoryChats()).filter((p) => !p.project_id);
  if (pending.length === 0) return 0;
  return countFlags(await chatFlags(await requireAesKey(), pending));
}

const FLAGS_PER_CALL = 30;

function flagBatches(chats: ChatFlags[]): ChatFlags[][] {
  const batches: ChatFlags[][] = [];
  let current: ChatFlags[] = [];
  let count = 0;
  for (const chat of chats) {
    if (current.length > 0 && count + chat.flags.length > FLAGS_PER_CALL) {
      batches.push(current);
      current = [];
      count = 0;
    }
    current.push(chat);
    count += chat.flags.length;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

// A file that doesn't open on this device reads as empty, so the model must not see it: rewriting it would
// wipe what it holds.
function treeForModel(tree: MemoryCategory[]) {
  return tree.filter((c) => !c.undecryptable).map((c) => ({
    name: c.name,
    files: c.files
      .filter((f) => !f.undecryptable)
      .map((f) => ({ fileId: f.id, name: f.name, description: f.description, content: f.content })),
  }));
}

// Cursors advance after EVERY batch — an interrupted pass loses no progress and processes nothing twice.
export function markProcessed(batch: Pick<ChatBlock, "chatId" | "through">[]): Promise<void> {
  return apiJSON<void>("/api/memory/mark-processed", {
    method: "POST",
    body: JSON.stringify({ processed: batch.map((b) => ({ chat_id: b.chatId, through: b.through })) }),
  });
}

export async function refreshMemory(
  onProgress?: (progress: MemoryRefreshProgress) => void,
): Promise<MemoryCategory[] | null> {
  if (refreshRunning) throw new Error("Memory refresh is already running");
  if (!getMemorySettings().enabled) throw new Error("Memory is disabled");

  setRefreshRunning(true);
  let updated: MemoryCategory[] | null;
  try {
    updated = await withMemoryRefreshLock(async () => {
      const settings = getMemorySettings();
      if (!settings.enabled) throw new Error("Memory is disabled");
      const key = await requireAesKey();
      const pending = (await getPendingMemoryChats()).filter((p) => !p.project_id);
      if (pending.length === 0) return null;

      const chats = await chatFlags(key, pending);
      if (chats.length === 0) return null;

      const batches = flagBatches(chats);
      const tree = await getMemoryTree();
      for (let i = 0; i < batches.length; i++) {
        onProgress?.({ batch: i + 1, totalBatches: batches.length });
        const batch = batches[i];
        const flags = batch.flatMap((chat) => chat.flags);

        if (flags.length > 0) {
          // Runs in the enclave: flagged facts and the memory tree must never reach the backend in plaintext.
          const operations = await organizeMemoryE2E(HELPER_PROVIDER, treeForModel(tree), flags);
          for (const op of operations) {
            await applyOperation(tree, op);
          }
        }
        await markProcessed(batch);
      }
      return countFlags(chats) > 0 ? tree : null;
    });
  } finally {
    setRefreshRunning(false);
  }
  if (updated) memoryChanged.emit();
  return updated;
}

const LAYOUT_KEY = "karui_memory_layout";
const LAYOUT_VERSION = "2026-12";

const LAYOUT_NOTICE_KEY = "karui_memory_layout_notice";

function storedVersion(key: string): string | null {
  try {
    return window.localStorage.getItem(accountSettingKey(key));
  } catch {
    return null;
  }
}

function storeVersion(key: string): void {
  try {
    window.localStorage.setItem(accountSettingKey(key), LAYOUT_VERSION);
  } catch {}
}

export function needsMemoryLayoutUpdate(tree: MemoryCategory[]): boolean {
  return storedVersion(LAYOUT_KEY) !== LAYOUT_VERSION &&
    tree.some((c) => c.files.some((f) => f.content.trim()));
}

export async function memoryLayoutNoticeDue(): Promise<boolean> {
  if (!getMemorySettings().enabled) return false;
  if (storedVersion(LAYOUT_NOTICE_KEY) === LAYOUT_VERSION) return false;
  if (storedVersion(LAYOUT_KEY) === LAYOUT_VERSION) return false;
  return needsMemoryLayoutUpdate(await readMemoryTree());
}

export function dismissMemoryLayoutNotice(): void {
  storeVersion(LAYOUT_NOTICE_KEY);
}

// New files are written before old ones are deleted: a pass cut off halfway leaves duplicates, never a gap.
export async function updateMemoryLayout(): Promise<void> {
  if (refreshRunning) throw new Error("Memory is being organised. Try again in a moment.");
  setRefreshRunning(true);
  try {
    await withMemoryRefreshLock(async () => {
      const tree = await getMemoryTree();
      const { categories, replaced } = await rewriteMemoryE2E(HELPER_PROVIDER, treeForModel(tree));
      const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

      for (const next of categories) {
        const category = tree.find((c) => !c.undecryptable && sameName(c.name, next.name)) ??
          (await createMemoryCategory(next.name));
        for (const file of next.files) {
          await createMemoryFile(category.id, file.name, file.description, file.content);
        }
      }
      for (const file of tree.flatMap((c) => c.files)) {
        if (replaced.has(file.id)) await deleteMemoryFile(file.id);
      }
      for (const category of tree) {
        const emptied = category.files.every((file) => replaced.has(file.id));
        if (!emptied || category.undecryptable || isYou(category)) continue;
        const kept = categories.some((next) => sameName(next.name, category.name));
        if (!kept) await deleteMemoryCategory(category.id);
      }
    });
    storeVersion(LAYOUT_KEY);
  } finally {
    setRefreshRunning(false);
  }
  memoryChanged.emit();
}

export async function refreshProjectMemory(
  projectId: string,
  setBrief: (chatId: string, brief: string) => Promise<void>,
): Promise<void> {
  if (refreshRunning) return;
  setRefreshRunning(true);
  try {
    await withMemoryRefreshLock(async () => {
      const project = await getProject(projectId);
      if (!project.settings.memory) return;
      const key = await requireAesKey();
      const pending = (await getPendingMemoryChats()).filter((p) => p.project_id === projectId);
      const blocks = await chatBlocks(key, pending);
      if (blocks.length === 0) return;

      // The model must not rewrite a file it can't read, as in treeForModel.
      const files = (await listProjectMemory(projectId)).filter((file) => !file.undecryptable);
      for (const batch of buildBatches(blocks)) {
        const { operations, briefs } = await organizeProjectMemoryE2E(
          HELPER_PROVIDER,
          { name: project.name, goal: project.goal },
          files.map((f) => ({ fileId: f.id, name: f.name, description: f.description, content: f.content })),
          buildTranscript(batch),
          batch.map((b) => b.chatId),
        );
        for (const op of operations) {
          if (op.action === "create_file") {
            const fileName = op.file_name?.trim();
            if (fileName) {
              files.push(await createProjectMemoryFile(projectId, fileName, op.description, op.content));
            }
          } else if (op.action === "update_file") {
            const file = files.find((f) => f.id === op.file_id);
            if (!file) continue;
            Object.assign(
              file,
              await updateProjectMemoryFile(
                projectId,
                file.id,
                op.file_name?.trim() || file.name,
                op.description,
                op.content,
                file.updated_at,
              ),
            );
          }
        }
        for (const [chatId, brief] of briefs) await setBrief(chatId, brief).catch(() => {});
        await markProcessed(batch);
      }
      chatsChanged.emit();
    });
  } finally {
    setRefreshRunning(false);
  }
}

export async function maybeAutoMemory(
  chatId: string,
  answer: string,
  setBrief: (chatId: string, brief: string) => Promise<void>,
): Promise<void> {
  if (refreshRunning) return;
  if (!memoryWriteBlocks(answer).some((block) => block.action === "proposal")) return;
  const settings = getMemorySettings();
  try {
    const pending = await getPendingMemoryChats();
    const chat = pending.find((p) => p.chat_id === chatId);
    if (!chat || (!chat.project_id && !settings.enabled)) return;
    const pool = pending.filter((p) => p.project_id === chat.project_id);
    if (countFlags(await chatFlags(await requireAesKey(), pool)) < settings.flagsPerPass) return;
    if (chat.project_id) await refreshProjectMemory(chat.project_id, setBrief);
    else await refreshMemory();
  } catch {}
}
