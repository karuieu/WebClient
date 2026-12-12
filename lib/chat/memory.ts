// This module must not import ./chat (chat.ts imports it), so it has its own HTTP helpers.

import { accountSettingKey, getUser, requireAesKey } from "@/lib/account/session";
import { decryptField, encryptField, fieldAad, messageAad, type FieldKind } from "@/lib/account/crypto";
import { parseMessageContent } from "@/lib/messages/vision";
import {
  MEMORY_TRANSCRIPT_MAX_CHARS,
  organizeMemoryE2E,
  organizeProjectMemoryE2E,
  rewriteMemoryE2E,
  type MemoryFlag,
  type MemoryOperation,
} from "@/lib/chat/helperPhases";
import { annotateMemoryWrites, memoryWriteBlocks } from "@/lib/messages/memoryWrite";
import { isUnverifiedAnswer } from "@/lib/messages/messageBlocks";
import { apiJSON } from "@/lib/core/api";
import { HELPER_PROVIDER } from "@/lib/models/providers";
import {
  createProjectMemoryFile,
  deleteProjectMemoryFile,
  getProject,
  listProjectMemory,
  updateProjectMemoryFile,
  type ProjectMemoryFile,
  type ProjectSettings,
} from "@/lib/projects/projects";

export interface MemorySettings {
  enabled: boolean;
  flagsPerPass: number;
  // An explicit "remember that…" is saved straight away; with this off it waits as a flag like any other fact.
  liveWrites: boolean;
}

export const DEFAULT_MEMORY_SETTINGS: MemorySettings = {
  enabled: false,
  flagsPerPass: 3,
  liveWrites: true,
};

const SETTINGS_KEY = "karui_memory_settings";

function normalizeSettings(raw: unknown): MemorySettings {
  const s = { ...DEFAULT_MEMORY_SETTINGS };
  if (raw && typeof raw === "object") {
    const r = raw as Partial<MemorySettings>;
    if (typeof r.enabled === "boolean") s.enabled = r.enabled;
    if (typeof r.flagsPerPass === "number" && Number.isFinite(r.flagsPerPass)) {
      s.flagsPerPass = Math.min(20, Math.max(1, Math.round(r.flagsPerPass)));
    }
    if (typeof r.liveWrites === "boolean") s.liveWrites = r.liveWrites;
  }
  return s;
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
  /** A field didn't open on this device (usually an older format); it reads as empty. */
  undecryptable?: boolean;
}

export interface MemoryCategory {
  id: string;
  name: string;
  updatedAt: string;
  files: MemoryFile[];
  /** The name didn't open on this device; it reads as empty. */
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
  const open = (cipher: string | null | undefined, kind: FieldKind) =>
    cipher
      ? decryptField(key, cipher, fieldAad(kind, raw.id)).catch(() => {
          undecryptable = true;
          return "";
        })
      : Promise.resolve("");
  const [name, description, content] = await Promise.all([
    open(raw.encrypted_name, "memory-file-name"),
    open(raw.encrypted_description, "memory-file-description"),
    open(raw.encrypted_content, "memory-file-content"),
  ]);
  const file: MemoryFile = { id: raw.id, categoryId: raw.category_id, name, description, content, updatedAt: raw.updated_at };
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

// Concurrent callers on a fresh account would each seed a default 'You' category. One in-flight fetch is shared so only one seeds it; the server cannot dedupe, since names are encrypted.
let inFlightTree: Promise<MemoryCategory[]> | null = null;

// Seeds the default 'You' category and 'Profile' file on a fresh account, and again when the old one no longer opens.
// The server cannot do this itself, since it has no key.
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

// A category whose name doesn't open may be the old 'You'; with no readable 'You' left, a fresh one is started.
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

const isYou = (c: MemoryCategory) => c.name.trim().toLowerCase() === "you";

export async function createMemoryCategory(name: string): Promise<MemoryCategory> {
  const key = await requireAesKey();
  const id = crypto.randomUUID();
  const encrypted_name = await encryptField(key, name, fieldAad("memory-category", id));
  const raw = await apiJSON<RawCategory>("/api/memory/categories", {
    method: "POST",
    body: JSON.stringify({ id, encrypted_name }),
  });
  window.dispatchEvent(new CustomEvent("karui-memory-updated"));
  return { id: raw.id, name, updatedAt: raw.updated_at, files: [] };
}

export async function renameMemoryCategory(categoryId: string, name: string): Promise<MemoryCategory> {
  const key = await requireAesKey();
  const encrypted_name = await encryptField(key, name, fieldAad("memory-category", categoryId));
  const raw = await apiJSON<RawCategory>(`/api/memory/categories/${categoryId}`, {
    method: "PATCH",
    body: JSON.stringify({ encrypted_name }),
  });
  window.dispatchEvent(new CustomEvent("karui-memory-updated"));
  return { id: raw.id, name, updatedAt: raw.updated_at, files: [] };
}

export async function deleteMemoryCategory(categoryId: string): Promise<void> {
  await apiJSON<void>(`/api/memory/categories/${categoryId}`, { method: "DELETE" });
  window.dispatchEvent(new CustomEvent("karui-memory-updated"));
}

async function encryptFileFields(key: CryptoKey, fileId: string, name: string, description: string, content: string) {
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
  content: string
): Promise<MemoryFile> {
  const key = await requireAesKey();
  const id = crypto.randomUUID();
  const raw = await apiJSON<RawFile>(`/api/memory/categories/${categoryId}/files`, {
    method: "POST",
    body: JSON.stringify({ id, ...(await encryptFileFields(key, id, name, description, content)) }),
  });
  window.dispatchEvent(new CustomEvent("karui-memory-updated"));
  return { id: raw.id, categoryId, name, description, content, updatedAt: raw.updated_at };
}

// Passed back verbatim: a Date would drop microseconds and never match. A write over a newer version is refused with 409.
export async function updateMemoryFile(
  fileId: string,
  name: string,
  description: string,
  content: string,
  expectedUpdatedAt?: string
): Promise<MemoryFile> {
  const key = await requireAesKey();
  const raw = await apiJSON<RawFile>(`/api/memory/files/${fileId}`, {
    method: "PATCH",
    body: JSON.stringify({
      ...(await encryptFileFields(key, fileId, name, description, content)),
      ...(expectedUpdatedAt ? { expected_updated_at: expectedUpdatedAt } : {}),
    }),
  });
  window.dispatchEvent(new CustomEvent("karui-memory-updated"));
  return { id: raw.id, categoryId: raw.category_id, name, description, content, updatedAt: raw.updated_at };
}

export async function deleteMemoryFile(fileId: string): Promise<void> {
  await apiJSON<void>(`/api/memory/files/${fileId}`, { method: "DELETE" });
  window.dispatchEvent(new CustomEvent("karui-memory-updated"));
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

/**
 * Every memory file (decrypted) as the index for the decision phase. Choosing which files reach the prompt happens in the enclave, so the backend never sees either.
 * Reading starts at once, but nothing is returned, and no default folder created, until `allowed` says the chat uses memory.
 */
export async function getMemoryFilesForChat(allowed: Promise<boolean>): Promise<MemoryFileForChat[]> {
  if (!getMemorySettings().enabled) return [];
  const reading = readMemoryTree();
  reading.catch(() => {});
  try {
    if (!(await allowed)) return [];
    const read = await reading;
    const tree = lacksYou(read) ? await getMemoryTree() : read;
    return tree.flatMap((c) =>
      c.files.map((f) => ({ id: f.id, category: c.name, name: f.name, description: f.description, content: f.content, updatedAt: f.updatedAt }))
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
    return (you?.files ?? []).map((f) => ({ id: f.id, category: "You", name: f.name, description: f.description, content: f.content, updatedAt: f.updatedAt }));
  } catch {
    return [];
  }
}

export async function hasYouFolder(): Promise<boolean> {
  try {
    return (await getMemoryTree()).some((c) => c.name.trim().toLowerCase() === "you");
  } catch {
    return false;
  }
}

export async function copyYouIntoProject(projectId: string, settings: ProjectSettings): Promise<Pick<ProjectSettings, "youCopyIds" | "youCopiedAt">> {
  const tree = await getMemoryTree();
  const you = tree.find((c) => c.name.trim().toLowerCase() === "you");
  if (!you) throw new Error("There's no “You” folder in your memory.");
  for (const id of settings.youCopyIds) await deleteProjectMemoryFile(projectId, id).catch(() => {});
  const copies: ProjectMemoryFile[] = [];
  for (const f of you.files) copies.push(await createProjectMemoryFile(projectId, f.name, f.description, f.content));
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

interface RawMessageRow {
  id: string;
  role: "user" | "assistant";
  encrypted_content: string;
  created_at: string;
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

// Transcript text for the organising pass. Phase blocks are dropped, but <memory_write> proposals become marked lines so the pass sees them. <notice> is UI metadata and never enters the transcript.
export function stripAssistantBlocks(content: string): string {
  return annotateMemoryWrites(content)
    .replace(/<notice>[\s\S]*?(<\/notice>|$)/g, "")
    .replace(/<reasoning>[\s\S]*?(<\/reasoning>|$)/g, "")
    .replace(/<search>[\s\S]*?(<\/search>|$)/g, "")
    .replace(/<vision>[\s\S]*?(<\/vision>|$)/g, "")
    .replace(/<library>[\s\S]*?(<\/library>|$)/g, "")
    .replace(/<skills_used>[\s\S]*?(<\/skills_used>|$)/g, "")
    .replace(/<artifacts_read>[\s\S]*?(<\/artifacts_read>|$)/g, "")
    .replace(/<helper_message>[\s\S]*?(<\/helper_message>|$)/g, "")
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

// Splits a chat into blocks that each fit a transcript, each with its own cursor, so no part is cut off while its cursor still advances.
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
    if (size + turnChars(turn) > MEMORY_TRANSCRIPT_MAX_CHARS) flush();
    turns.push(turn);
    size += turnChars(turn);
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

// Returns false when nothing is saved, including while the organising pass runs: that pass rewrites files from the tree it fetched and would overwrite the edit silently.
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
      await updateProjectMemoryFile(projectId, edit.fileId, edit.name, edit.description, edit.content, edit.updatedAt);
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
    const updated = await updateMemoryFile(file.id, op.file_name?.trim() || file.name, op.description, op.content, file.updatedAt);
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
    })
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
  const chats: ReadChat[] = [];
  for (const p of pending) {
    const rawMessages = await apiJSON<RawMessageRow[]>(`/api/chats/${p.chat_id}/messages`, { method: "GET" });
    const cursor = p.processed_at ? new Date(p.processed_at).getTime() : 0;
    const fresh = rawMessages.filter((m) => new Date(m.created_at).getTime() > cursor);
    if (fresh.length === 0) continue;

    const turns: Turn[] = [];
    for (const m of fresh) {
      let content = "";
      try {
        content = await decryptField(key, m.encrypted_content, messageAad(p.chat_id, m.id, m.role));
      } catch {
        continue;
      }
      if (m.role === "assistant") {
        if (isUnverifiedAnswer(content)) continue;
      } else {
        const parsed = parseMessageContent(content);
        content = parsed.text;
        if (parsed.images.length > 0) content += `\n[attached ${parsed.images.length} image(s)]`;
        if (parsed.files.length > 0) content += `\n[attached ${parsed.files.length} file(s)]`;
      }
      turns.push({ role: m.role, content, at: m.created_at });
    }
    chats.push({ chatId: p.chat_id, turns, through: fresh[fresh.length - 1].created_at });
  }
  return chats;
}

interface ChatFlags {
  chatId: string;
  through: string;
  flags: MemoryFlag[];
}

// Explicit saves were written at the time, so only proposals count as flags.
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
      flags.push({ fact: block.text, suggestedFile: block.file ? `${block.category ?? "?"} / ${block.file}` : null, said });
    }
  }
  return flags;
}

async function chatFlags(key: CryptoKey, pending: PendingMemoryChat[]): Promise<ChatFlags[]> {
  return (await readFreshTurns(key, pending)).map((chat) => ({ chatId: chat.chatId, through: chat.through, flags: flagsIn(chat.turns) }));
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

// A file that doesn't open on this device reads as empty, so the model must not see it: rewriting it would wipe what it holds.
function treeForModel(tree: MemoryCategory[]) {
  return tree.filter((c) => !c.undecryptable).map((c) => ({
    name: c.name,
    files: c.files
      .filter((f) => !f.undecryptable)
      .map((f) => ({ fileId: f.id, name: f.name, description: f.description, content: f.content })),
  }));
}

// Cursors advance after EVERY batch — an interrupted pass loses no progress and
// processes nothing twice.
function markProcessed(batch: Pick<ChatBlock, "chatId" | "through">[]): Promise<void> {
  return apiJSON<void>("/api/memory/mark-processed", {
    method: "POST",
    body: JSON.stringify({ processed: batch.map((b) => ({ chat_id: b.chatId, through: b.through })) }),
  });
}

// Returns the updated tree, or null if there was nothing to process. Throws on error; batches already saved remain and the cursors stay consistent.
export async function refreshMemory(
  onProgress?: (progress: MemoryRefreshProgress) => void
): Promise<MemoryCategory[] | null> {
  if (refreshRunning) throw new Error("Memory refresh is already running");
  if (!getMemorySettings().enabled) throw new Error("Memory is disabled");

  refreshRunning = true;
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
    refreshRunning = false;
  }
  // After the flag is cleared: a listener that asks isMemoryRefreshRunning() must hear "no".
  if (updated) window.dispatchEvent(new CustomEvent("karui-memory-updated"));
  return updated;
}

// Memory built before the organising rules of December 2026 is rewritten once, when the user asks. Remembered per device.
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
  return storedVersion(LAYOUT_KEY) !== LAYOUT_VERSION && tree.some((c) => c.files.some((f) => f.content.trim()));
}

// Read without getMemoryTree, which would start a "You" folder on an account that has none.
export async function memoryLayoutNoticeDue(): Promise<boolean> {
  if (!getMemorySettings().enabled || storedVersion(LAYOUT_NOTICE_KEY) === LAYOUT_VERSION || storedVersion(LAYOUT_KEY) === LAYOUT_VERSION) return false;
  return needsMemoryLayoutUpdate(await readMemoryTree());
}

export function dismissMemoryLayoutNotice(): void {
  storeVersion(LAYOUT_NOTICE_KEY);
}

// New files are written before old ones are deleted: a pass cut off halfway leaves duplicates, never a gap.
export async function updateMemoryLayout(): Promise<void> {
  if (refreshRunning) throw new Error("Memory is being organised. Try again in a moment.");
  refreshRunning = true;
  try {
    await withMemoryRefreshLock(async () => {
      const tree = await getMemoryTree();
      const { categories, replaced } = await rewriteMemoryE2E(HELPER_PROVIDER, treeForModel(tree));
      const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

      for (const next of categories) {
        const category = tree.find((c) => !c.undecryptable && sameName(c.name, next.name)) ?? (await createMemoryCategory(next.name));
        for (const file of next.files) await createMemoryFile(category.id, file.name, file.description, file.content);
      }
      for (const file of tree.flatMap((c) => c.files)) {
        if (replaced.has(file.id)) await deleteMemoryFile(file.id);
      }
      for (const c of tree) {
        const emptied = c.files.every((f) => replaced.has(f.id));
        if (emptied && !c.undecryptable && !isYou(c) && !categories.some((next) => sameName(next.name, c.name))) await deleteMemoryCategory(c.id);
      }
    });
    storeVersion(LAYOUT_KEY);
  } finally {
    refreshRunning = false;
  }
  window.dispatchEvent(new CustomEvent("karui-memory-updated"));
}

export async function refreshProjectMemory(
  projectId: string,
  setBrief: (chatId: string, brief: string) => Promise<void>
): Promise<void> {
  if (refreshRunning) return;
  refreshRunning = true;
  try {
    await withMemoryRefreshLock(async () => {
      const project = await getProject(projectId);
      if (!project.settings.memory) return;
      const key = await requireAesKey();
      const pending = (await getPendingMemoryChats()).filter((p) => p.project_id === projectId);
      const blocks = await chatBlocks(key, pending);
      if (blocks.length === 0) return;

      const files = await listProjectMemory(projectId);
      for (const batch of buildBatches(blocks)) {
        const { operations, briefs } = await organizeProjectMemoryE2E(
          HELPER_PROVIDER,
          { name: project.name, goal: project.goal },
          files.map((f) => ({ fileId: f.id, name: f.name, description: f.description, content: f.content })),
          buildTranscript(batch),
          batch.map((b) => b.chatId)
        );
        for (const op of operations) {
          if (op.action === "create_file" && op.file_name?.trim()) {
            files.push(await createProjectMemoryFile(projectId, op.file_name.trim(), op.description, op.content));
          } else if (op.action === "update_file") {
            const file = files.find((f) => f.id === op.file_id);
            if (!file) continue;
            Object.assign(file, await updateProjectMemoryFile(projectId, file.id, op.file_name?.trim() || file.name, op.description, op.content, file.updated_at));
          }
        }
        for (const [chatId, brief] of briefs) await setBrief(chatId, brief).catch(() => {});
        await markProcessed(batch);
      }
      window.dispatchEvent(new CustomEvent("karui-reload-chats"));
    });
  } finally {
    refreshRunning = false;
  }
}

// The flag count only grows when an answer flags a fact, so other answers skip the check. A project's flags run its own pass.
// Errors are swallowed: automation must not interfere with the conversation.
export async function maybeAutoMemory(
  chatId: string,
  answer: string,
  setBrief: (chatId: string, brief: string) => Promise<void>
): Promise<void> {
  if (refreshRunning || !memoryWriteBlocks(answer).some((block) => block.action === "proposal")) return;
  const settings = getMemorySettings();
  try {
    const pending = await getPendingMemoryChats();
    const chat = pending.find((p) => p.chat_id === chatId);
    if (!chat || (!chat.project_id && !settings.enabled)) return;
    const pool = pending.filter((p) => p.project_id === chat.project_id);
    if (countFlags(await chatFlags(await requireAesKey(), pool)) < settings.flagsPerPass) return;
    if (chat.project_id) await refreshProjectMemory(chat.project_id, setBrief);
    else await refreshMemory();
  } catch {
  }
}
