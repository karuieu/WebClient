import { estimateTokens } from "@/lib/messages/context";
import {
  type Artifact,
  artifactPath,
  type BlockWrite,
  libraryPath,
  parseArtifacts,
  planWrites,
  setArtifactAttrs,
  tagAttr,
} from "@/lib/artifacts/artifacts";
import { block } from "@/lib/messages/blocks";
import { extractPdfText } from "@/lib/projects/pdfText";
import {
  keepFileVersion,
  type LibraryFileMeta,
  listProjectFiles,
  readProjectFiles,
  updateProjectFile,
  uploadProjectFiles,
} from "@/lib/projects/projects";
import { statusOf } from "@/lib/core/errors";

export interface LibraryIndexEntry {
  id: string;
  path: string;
  size: number;
  preview: string;
}

const MB = 1024 * 1024;

// Per-project limit in bytes. The server enforces the same number.
export const LIBRARY_LIMITS = {
  free: { bytes: 25 * MB, files: 100 },
  pro: { bytes: 250 * MB, files: 2000 },
} as const;

const MAX_TEXT_FILE_BYTES = 2 * MB;
export const MAX_PDF_BYTES = 50 * MB;

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  "dist",
  "build",
  "out",
  "target",
  "vendor",
  "__pycache__",
  ".venv",
  "venv",
  "coverage",
  ".turbo",
  ".cache",
  ".idea",
  ".vscode",
]);

const LOCKFILES = new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lockb",
  "Cargo.lock",
  "poetry.lock",
  "Pipfile.lock",
  "composer.lock",
  "Gemfile.lock",
  "go.sum",
]);

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "mdx",
  "rst",
  "org",
  "tex",
  "bib",
  "csv",
  "tsv",
  "json",
  "jsonl",
  "yaml",
  "yml",
  "toml",
  "ini",
  "cfg",
  "conf",
  "xml",
  "html",
  "htm",
  "css",
  "scss",
  "sass",
  "less",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "ts",
  "tsx",
  "vue",
  "svelte",
  "astro",
  "py",
  "ipynb",
  "go",
  "rs",
  "java",
  "kt",
  "kts",
  "scala",
  "swift",
  "c",
  "h",
  "cpp",
  "cc",
  "hpp",
  "cs",
  "rb",
  "php",
  "pl",
  "lua",
  "r",
  "jl",
  "dart",
  "ex",
  "exs",
  "erl",
  "hs",
  "ml",
  "clj",
  "sh",
  "bash",
  "zsh",
  "fish",
  "ps1",
  "bat",
  "sql",
  "graphql",
  "gql",
  "proto",
  "tf",
  "hcl",
  "dockerfile",
  "gradle",
  "cmake",
  "make",
  "mk",
  "log",
  "srt",
  "vtt",
  "svg",
]);

export interface PickedPath {
  file: File;
  path: string;
}

export interface PreparedFile {
  path: string;
  content: string;
  size: number;
  preview: string;
}

interface PreparedSelection {
  items: PickedItem[];
  skipped: SkippedItem[];
  files: Map<string, PreparedFile[]>;
}

function extension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot + 1).toLowerCase();
}

export function isPdf(name: string, mime: string): boolean {
  return extension(name) === "pdf" || mime === "application/pdf";
}

export type PickedItem =
  | { kind: "file"; id: string; name: string; size: number }
  | { kind: "folder"; id: string; name: string; files: { path: string; size: number }[] };
export type SkipReason = "folder" | "binary" | "secret" | "too-big" | "lockfile" | "unreadable";
export type SkippedItem = { path: string; reason: SkipReason };

type PathCheck = { skip: SkipReason; at: string } | { skip: null; pdf: boolean };

export function checkPath(path: string, size: number, mime = ""): PathCheck {
  const parts = path.split("/");
  const ignoredDirIndex = parts.slice(0, -1).findIndex((part) => IGNORED_DIRS.has(part));
  if (ignoredDirIndex !== -1) {
    return { skip: "folder", at: `${parts.slice(0, ignoredDirIndex + 1).join("/")}/` };
  }

  const name = parts[parts.length - 1];
  if (name === ".env" || name.startsWith(".env.")) return { skip: "secret", at: path };
  if (LOCKFILES.has(name)) return { skip: "lockfile", at: path };

  if (isPdf(name, mime)) {
    return size > MAX_PDF_BYTES ? { skip: "too-big", at: path } : { skip: null, pdf: true };
  }
  const ext = extension(name);
  const isText = mime.startsWith("text/") ||
    mime === "application/json" ||
    mime === "application/xml" ||
    TEXT_EXTENSIONS.has(ext) ||
    (ext === "" && mime === "");
  if (!isText) return { skip: "binary", at: path };
  if (size > MAX_TEXT_FILE_BYTES) return { skip: "too-big", at: path };
  return { skip: null, pdf: false };
}

export function previewOf(content: string): string {
  const lines = content.split("\n").map((l) => l.trim()).filter(Boolean);
  const heading = lines.find((l) => /^#{1,3}\s/.test(l));
  return (heading ?? lines[0] ?? "").slice(0, 200);
}

function failureReason(error: unknown): string {
  const status = statusOf(error);
  if (status === 409) return "the file changed in the meantime";
  if (status === 507) return "the Library is full";
  return "it couldn't be saved";
}

type SaveResult = Record<string, string>;

async function createFile(projectId: string, path: string, content: string): Promise<SaveResult> {
  return uploadProjectFiles(projectId, [{ path, content, preview: previewOf(content) }]).then(
    () => ({ path, saved: "created" }),
    () => ({ path, saved: "failed" }),
  );
}

async function replaceFile(
  projectId: string,
  file: LibraryFileMeta,
  content: string,
  saved: string,
): Promise<SaveResult> {
  return updateProjectFile(projectId, file, content, previewOf(content), true).then(
    () => ({ path: file.path, saved }),
    (error: unknown) => ({ path: file.path, saved: "failed", reason: failureReason(error) }),
  );
}

async function saveWrite(
  projectId: string,
  write: BlockWrite,
  files: Map<string, LibraryFileMeta>,
): Promise<SaveResult | null> {
  if (write.kind === "merged") return null;
  if (write.kind === "failed") {
    return { ...(write.path && { path: write.path }), saved: "failed", reason: write.reason };
  }
  const file = files.get(write.path);
  if (!file) return createFile(projectId, write.path, write.content);
  if (write.changes === undefined) return replaceFile(projectId, file, write.content, "updated");
  const result = await replaceFile(projectId, file, write.content, "edited");
  return result.saved === "edited" ? { ...result, changes: String(write.changes) } : result;
}

async function currentTexts(
  projectId: string,
  closed: Artifact[],
  files: Map<string, LibraryFileMeta>,
): Promise<Map<string, string | undefined>> {
  const changed = closed
    .filter((artifact) => artifact.path)
    .map((artifact) => files.get(artifactPath(artifact)))
    .filter((file) => file !== undefined);
  let texts: Map<string, string>;
  if (changed.length > 0) {
    const ids = [...new Set(changed)];
    texts = await readProjectFiles(projectId, ids).catch(() => new Map<string, string>());
  } else {
    texts = new Map<string, string>();
  }
  return new Map([...files.values()].map((file) => [file.path, texts.get(file.id)]));
}

const KEEP_TAG = /<keep_version\b([^>]*?)\/?>(?:\s*<\/keep_version>)?/g;

// <keep_version path="…"/> from the model becomes a <kept_version> block, which shows as a step under the
// answer.
async function keepVersions(
  projectId: string,
  content: string,
  files: Map<string, LibraryFileMeta>,
): Promise<string> {
  const blocks: string[] = [];
  for (const [, attrs] of content.matchAll(KEEP_TAG)) {
    const path = tagAttr(attrs, "path").replace(/^\.?\//, "");
    const file = files.get(path);
    const kept = file ? await keepFileVersion(projectId, file.id).then(() => true, () => false) : false;
    blocks.push(block("kept_version", { path, status: kept ? "ok" : "error" }));
  }
  let index = 0;
  return content.replace(KEEP_TAG, () => blocks[index++]);
}

export async function saveArtifactsToLibrary(projectId: string, content: string): Promise<string> {
  const closed = parseArtifacts(content).artifacts.filter((a) => !a.streaming);
  if (closed.length === 0 && !content.match(KEEP_TAG)) return content;

  let files: Map<string, LibraryFileMeta>;
  try {
    files = new Map((await listProjectFiles(projectId)).files.map((file) => [file.path, file]));
  } catch {
    return content;
  }

  const kept = await keepVersions(projectId, content, files);
  const writes = planWrites(
    closed,
    await currentTexts(projectId, closed, files),
    "the file isn't in the Library",
  );
  const results: (SaveResult | null)[] = [];
  for (const write of writes) results.push(await saveWrite(projectId, write, files));
  return setArtifactAttrs(kept, results, writes.map((w) => (w.kind === "merged" ? null : undefined)));
}

export async function saveArtifactToLibrary(projectId: string, artifact: Artifact): Promise<string> {
  const listing = await listProjectFiles(projectId);
  const path = libraryPath(artifact, new Set(listing.files.map((f) => f.path)));
  await uploadProjectFiles(projectId, [{
    path,
    content: artifact.content,
    preview: previewOf(artifact.content),
  }]);
  return path;
}

export function byteSize(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function fromInput(files: File[], asFolder: boolean): PickedPath[] {
  return files.map((file) => ({ file, path: (asFolder && file.webkitRelativePath) || file.name }));
}

function readEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => reader.readEntries(resolve, reject));
}

function entryFile(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

async function walk(entry: FileSystemEntry, out: PickedPath[]): Promise<void> {
  const path = entry.fullPath.replace(/^\//, "");
  if (entry.isFile) {
    out.push({ file: await entryFile(entry as FileSystemFileEntry), path });
    return;
  }
  if (IGNORED_DIRS.has(entry.name)) {
    out.push({ file: new File([], ".ignored"), path: `${path}/.ignored` });
    return;
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  for (let batch = await readEntries(reader); batch.length > 0; batch = await readEntries(reader)) {
    for (const child of batch) await walk(child, out);
  }
}

export async function fromDataTransfer(data: DataTransfer): Promise<PickedPath[]> {
  const entries = Array.from(data.items)
    .map((item) => item.webkitGetAsEntry?.())
    .filter((e): e is FileSystemEntry => !!e);
  if (entries.length === 0) return fromInput(Array.from(data.files), false);
  const out: PickedPath[] = [];
  for (const entry of entries) await walk(entry, out);
  return out;
}

export async function prepareFiles(
  picked: PickedPath[],
  onReadingPdfs?: (count: number) => void,
): Promise<PreparedSelection> {
  const skipped: SkippedItem[] = [];
  const seen = new Set<string>();
  const accepted: { file: File; path: string; pdf: boolean }[] = [];

  for (const pickedFile of picked) {
    const check = checkPath(pickedFile.path, pickedFile.file.size, pickedFile.file.type);
    if (check.skip) {
      if (!seen.has(check.at)) skipped.push({ path: check.at, reason: check.skip });
      seen.add(check.at);
    } else {
      accepted.push({ ...pickedFile, pdf: check.pdf });
    }
  }

  const pdfs = accepted.filter((file) => file.pdf).length;
  if (pdfs) onReadingPdfs?.(pdfs);

  const ready: PreparedFile[] = [];
  for (const { file, path, pdf } of accepted) {
    let content: string;
    try {
      content = pdf ? await extractPdfText(file) : await file.text();
    } catch {
      skipped.push({ path, reason: "unreadable" });
      continue;
    }
    // A NUL byte means the "text" file is binary after all; an empty PDF is a scan.
    if (content.includes("\u0000")) {
      skipped.push({ path, reason: "binary" });
      continue;
    }
    if (pdf && !content.trim()) {
      skipped.push({ path, reason: "unreadable" });
      continue;
    }
    const size = byteSize(content);
    if (size > MAX_TEXT_FILE_BYTES) {
      skipped.push({ path, reason: "too-big" });
      continue;
    }
    ready.push({ path, content, size, preview: previewOf(content) });
  }
  if (pdfs) onReadingPdfs?.(0);

  const { items, files } = groupPreparedFiles(ready);
  return { items, skipped, files };
}

function groupPreparedFiles(ready: PreparedFile[]): Pick<PreparedSelection, "items" | "files"> {
  const items: PickedItem[] = [];
  const files = new Map<string, PreparedFile[]>();
  const folders = new Map<string, PreparedFile[]>();
  for (const file of ready) {
    const slash = file.path.indexOf("/");
    if (slash === -1) {
      const id = crypto.randomUUID();
      items.push({ kind: "file", id, name: file.path, size: file.size });
      files.set(id, [file]);
    } else {
      const root = file.path.slice(0, slash);
      folders.set(root, [...(folders.get(root) ?? []), file]);
    }
  }
  for (const [name, list] of folders) {
    const id = crypto.randomUUID();
    items.push({
      kind: "folder",
      id,
      name,
      files: list.map((file) => ({ path: file.path, size: file.size })),
    });
    files.set(id, list);
  }
  return { items, files };
}

export function libraryBlock(
  files: LibraryIndexEntry[],
  contents: Map<string, string>,
  tokenCap: number,
): string {
  const parts: string[] = [];
  let left = tokenCap;
  for (const file of files) {
    const content = contents.get(file.id);
    if (content === undefined || left <= 0) continue;
    const tokens = estimateTokens(content);
    let body: string;
    if (tokens <= left) {
      body = content;
    } else {
      const cut = Math.max(0, Math.floor(content.length * (left / tokens)));
      body = content.slice(0, cut) + "\n[…the rest of this file didn't fit]";
    }
    left -= Math.min(tokens, left);
    parts.push(`<file path=${JSON.stringify(file.path)}>\n${body}\n</file>`);
  }
  return parts.join("\n");
}
