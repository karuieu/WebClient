import type { MadeFile } from "@/lib/code/codeSession";
import type { PageCard } from "@/lib/messages/pageCard";

export type ToolCallFailure = "format" | "unfinished" | "unknown_tool" | "unavailable";

export type Notice =
  | { kind: "stopped" }
  | { kind: "unverified" }
  | { kind: "repetition_stopped" }
  | { kind: "tool_call_failed"; reason: ToolCallFailure }
  | { kind: "search_unavailable"; reason: "limit"; resetAt?: string }
  | { kind: "search_unavailable"; reason: "exhausted" | "error" };

export interface MemoryWrite {
  action: "edit" | "proposal";
  file_id: string | null;
  category: string | null;
  file: string | null;
  text: string;
}

interface WrittenBlocks {
  notice: Notice;
  search: { query: string; results: { title: string; url: string }[] };
  fetched_page: { url: string; title: string; status: "ok" | "error"; card?: PageCard; from?: "extension" };
  tool: { connector: string; tool: string; status: "ok" | "error" | "declined" };
  library: { paths: string[] };
  skills_used: { names: string[] };
  artifacts_read: { titles: string[] };
  memory_read: { files: string[] };
  memory_write: MemoryWrite;
  kept_version: { path: string; status: "ok" | "error" };
  code_run: { code: string; output: string; error: string; charts: MadeFile[]; files: MadeFile[] };
}

export type WrittenTag = keyof WrittenBlocks;

export type BlockTag = WrittenTag | "reasoning" | "vision" | "helper_message";

export const UI_STEP_TAGS: readonly BlockTag[] = [
  "notice",
  "search",
  "fetched_page",
  "tool",
  "library",
  "skills_used",
  "artifacts_read",
  "memory_read",
  "kept_version",
  "code_run",
  "helper_message",
];

const STREAMED_TAGS: ReadonlySet<BlockTag> = new Set(["reasoning", "helper_message"]);

export const REASONING_OPEN = "<reasoning>";
export const REASONING_CLOSE = "</reasoning>";
const THINK_CLOSE = "</think>";

export function blockJSON(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

export function block<T extends WrittenTag>(tag: T, data: WrittenBlocks[T]): string {
  return `<${tag}>${blockJSON(data)}</${tag}>`;
}

export function noticeBlock(notice: Notice): string {
  return block("notice", notice);
}

export const STOPPED_NOTICE = noticeBlock({ kind: "stopped" });
export const UNVERIFIED_NOTICE = noticeBlock({ kind: "unverified" });
export const REPETITION_NOTICE = noticeBlock({ kind: "repetition_stopped" });

function blockPattern(tags: readonly BlockTag[]): RegExp {
  const parts = tags.map((tag) => {
    const close = STREAMED_TAGS.has(tag) ? `(?:</${tag}>|$)` : `</${tag}>`;
    return `<${tag}>[\\s\\S]*?${close}`;
  });
  return new RegExp(parts.join("|"), "g");
}

export function removeBlocks(content: string, tags: readonly BlockTag[]): string {
  return content.replace(blockPattern(tags), "");
}

export function blocksOf(content: string, tag: WrittenTag): string[] {
  const pattern = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g");
  return [...content.matchAll(pattern)].map((match) => match[1]);
}

export function splitThought(inner: string): { thought: string; leak: string | null } {
  const cut = inner.indexOf(THINK_CLOSE);
  const thoughtPart = cut === -1 ? inner : inner.slice(0, cut);
  return {
    thought: thoughtPart.replace(/^\s*<think>/, "").trim(),
    leak: cut === -1 ? null : inner.slice(cut + THINK_CLOSE.length),
  };
}

const REASONING_BLOCK = /<reasoning>([\s\S]*?)(?:<\/reasoning>|$)/g;

export function stripReasoning(content: string): string {
  return content.replace(REASONING_BLOCK, (_, inner: string) => splitThought(inner).leak ?? "");
}

export function reasoningOf(content: string): string {
  return [...content.matchAll(REASONING_BLOCK)]
    .map((match) => splitThought(match[1]).thought)
    .filter(Boolean)
    .join("\n\n");
}
