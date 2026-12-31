import { type Fields, isFields, parseJSON, trimmed } from "@/lib/core/json";
import { fenced } from "@/lib/messages/fence";
import type { ChatTextFile } from "@/lib/messages/vision";
import { domainOf } from "@/lib/ui/domainOf";

type ImportedTurn = { role: "user" | "assistant"; text: string; files: ChatTextFile[]; at?: number };

export type ImportedConversation = {
  source: "chatgpt" | "claude";
  id: string;
  title: string;
  createdAt?: number;
  updatedAt?: number;
  turns: ImportedTurn[];
};

// Neither company documents its export. The shapes here come from what current open-source readers of real exports
// describe, such as https://github.com/mohamed-chs/convoviz/tree/main/docs/dev.

type Node = { id: string; parent: string; at?: number; message: Fields };

const fieldsOf = (value: unknown): Fields => (isFields(value) ? value : {});
const listOf = (value: unknown): Fields[] => (Array.isArray(value) ? value.filter(isFields) : []);
const textOf = (value: unknown): string => (typeof value === "string" ? value : "");

const LAST_TIME = Date.UTC(9999, 0);

/** Seconds since 1970 in ChatGPT's export, ISO text in Claude's. */
function timeOf(value: unknown): number | undefined {
  const time = typeof value === "number" ? value * 1000 : Date.parse(textOf(value));
  return time > 0 && time < LAST_TIME ? Math.round(time) : undefined;
}

// An edited question or a retried answer starts a branch. The one on screen ends in `leaf`; without it, the branch with
// the newest message is the one used last.
function branchOf(nodes: Map<string, Node>, leaf: string): Node[] {
  let last = nodes.get(leaf);
  if (!last) for (const node of nodes.values()) if ((node.at ?? 0) >= (last?.at ?? 0)) last = node;
  const branch: Node[] = [];
  const seen = new Set<string>();
  for (let node = last; node && !seen.has(node.id); node = nodes.get(node.parent)) {
    seen.add(node.id);
    branch.push(node);
  }
  return branch.reverse();
}

function notImported(names: string[]): string {
  return names.length ? `[Not imported: ${names.join(", ")}]` : "";
}

const paragraphs = (parts: string[]): string => parts.filter((part) => part.trim()).join("\n\n");

function link(title: string, url: string): string {
  return `[${title.replace(/\s+/g, " ").replace(/[[\]]/g, "\\$&")}](<${url}>)`;
}

const isWebAddress = (url: string): boolean => /^https?:\/\/[^\s<>]+$/i.test(url);

// ChatGPT writes citations and other widgets as private-use characters: U+E200 kind U+E202 payload U+E201.
const MARKER = /\uE200(\w+)((?:\uE202[^\uE200-\uE202]*)*)\uE201/g;

function markerText(kind: string, payload: string[]): string {
  if (kind === "entity") {
    const entity = parseJSON(payload[0] ?? "");
    return Array.isArray(entity) ? textOf(entity[1]) : "";
  }
  if (kind !== "url" && kind !== "link") return "";
  const [label = "", target = ""] = payload;
  return isWebAddress(target) ? link(label, target) : label;
}

function citationText(reference: Fields): string {
  const alt = trimmed(reference.alt);
  if (alt) return alt.replace(/\[([^\]]+)\]\(\)/g, "$1");
  const pages = listOf(reference.items).filter((item) => isWebAddress(textOf(item.url)));
  return pages.map((item) => `(${link(domainOf(textOf(item.url)), textOf(item.url))})`).join(" ");
}

function withoutMarkers(text: string, metadata: Fields): string {
  let clean = text;
  for (const reference of listOf(metadata.content_references)) {
    const marker = textOf(reference.matched_text);
    if (!/^[\uE200【]/.test(marker) || marker.startsWith("\uE200entity")) continue;
    clean = clean.replace(marker, () => citationText(reference));
  }
  return clean
    .replace(MARKER, (_, kind: string, payload: string) => markerText(kind, payload.split("\uE202").slice(1)))
    .replace(/【\d+(?:†[^】]{0,80})?】/g, "")
    .replace(/[\uE200-\uE2FF]/g, "")
    .replace(/^:::writing\{[^}\n]*\}\n([\s\S]*?)\n:::$/gm, "$1");
}

function chatGptTurn({ message, at }: Node): ImportedTurn | null {
  const role = fieldsOf(message.author).role;
  const metadata = fieldsOf(message.metadata);
  const content = fieldsOf(message.content);
  if (role !== "user" && role !== "assistant") return null;
  if (metadata.is_visually_hidden_from_conversation === true) return null;
  if (metadata.is_thinking_preamble_message === true) return null;
  // An assistant message for anyone but the user is a call of a tool.
  if ((trimmed(message.recipient) || "all") !== "all") return null;
  if (content.content_type !== "text" && content.content_type !== "multimodal_text") return null;

  const parts: unknown[] = Array.isArray(content.parts) ? content.parts : [];
  const attachments = listOf(metadata.attachments);
  const listed = new Set(attachments.map((attachment) => attachment.id));
  const unnamed = parts.filter(isFields).flatMap((part) => {
    const pointer = textOf(part.asset_pointer);
    return pointer && !listed.has(pointer.split("://").pop()) ? ["image"] : [];
  });
  const written = parts.map((part) => (isFields(part) ? textOf(part.text) : textOf(part))).join("");
  // An interactive answer keeps its widget code in `parts` and its readable version here.
  const readable = trimmed(fieldsOf(metadata.model_dil_v2).fallbackMarkdown)
    .replace(/<escape>([\s\S]*?)<\/escape>/g, "$1");
  const text = role === "assistant" ? withoutMarkers(readable || written, metadata) : written;
  const files = attachments.map((attachment) => trimmed(attachment.name) || "file");
  return { role, at, files: [], text: paragraphs([text, notImported([...files, ...unnamed])]) };
}

function parseChatGpt(raw: Fields, mapping: Fields): ImportedConversation {
  const nodes = new Map<string, Node>();
  for (const [id, value] of Object.entries(mapping)) {
    const node = fieldsOf(value);
    const message = fieldsOf(node.message);
    nodes.set(id, { id, parent: textOf(node.parent), at: timeOf(message.create_time), message });
  }
  return {
    source: "chatgpt",
    id: textOf(raw.conversation_id) || textOf(raw.id),
    title: trimmed(raw.title),
    createdAt: timeOf(raw.create_time),
    updatedAt: timeOf(raw.update_time),
    turns: branchOf(nodes, textOf(raw.current_node)).flatMap((node) => chatGptTurn(node) ?? []),
  };
}

type ClaudeDocument = { title: string; language: string; content: string; turn: ImportedTurn };

const DOCUMENT_LANGUAGES: Record<string, string> = {
  "text/html": "html",
  "image/svg+xml": "svg",
  "application/vnd.ant.react": "jsx",
  "application/vnd.ant.mermaid": "mermaid",
};

// Claude kept a document as the calls that wrote it. In October 2026 the tools were renamed, so each has two names.
function writeDocument(documents: Map<string, ClaudeDocument>, turn: ImportedTurn, tool: Fields): void {
  const input = fieldsOf(tool.input);
  const command = tool.name === "artifacts" ? input.command : tool.name;
  const path = textOf(input.path) || textOf(input.file_path);
  const key = textOf(input.id) || path;
  const known = documents.get(key);
  const before = textOf(input.old_str) || textOf(input.old_string);
  const body = [input.content, input.file_text].find((value) => typeof value === "string");
  if (["create", "rewrite", "create_file", "Write"].includes(textOf(command)) && typeof body === "string") {
    const type = textOf(input.type);
    const extension = /\.(\w+)$/.exec(path)?.[1] ?? "";
    documents.set(key, {
      title: trimmed(input.title) || known?.title || path.split("/").pop() || "Document",
      language: DOCUMENT_LANGUAGES[type] ?? (textOf(input.language) || known?.language || extension),
      content: body,
      turn,
    });
  } else if (known && before && ["update", "str_replace", "Edit"].includes(textOf(command))) {
    const after = textOf(input.new_str) || textOf(input.new_string);
    known.content = input.replace_all === true
      ? known.content.replaceAll(before, () => after)
      : known.content.replace(before, () => after);
    known.turn = turn;
  }
}

function claudeTurn({ message, at }: Node, documents: Map<string, ClaudeDocument>): ImportedTurn | null {
  if (message.sender !== "human" && message.sender !== "assistant") return null;
  const role = message.sender === "human" ? "user" : "assistant";
  const attachments = listOf(message.attachments);
  const files = attachments
    .filter((attachment) => textOf(attachment.extracted_content).trim())
    .map((attachment) => ({
      name: trimmed(attachment.file_name) || "Pasted text",
      content: textOf(attachment.extracted_content),
    }));
  const missing = [...attachments, ...listOf(message.files)]
    .map((file) => trimmed(file.file_name) || "file")
    .filter((name) => !files.some((file) => file.name === name));

  const turn: ImportedTurn = { role, at, files, text: "" };
  const blocks = listOf(message.content);
  const written = blocks.filter((block) => block.type === "text" || block.type === "voice_note");
  blocks.filter((block) => block.type === "tool_use").forEach((tool) => writeDocument(documents, turn, tool));
  const sources = new Set(
    written.flatMap((block) => listOf(block.citations))
      .map((citation) => textOf(fieldsOf(citation.details).url) || textOf(citation.url))
      .filter(isWebAddress),
  );
  turn.text = paragraphs([
    paragraphs(written.map((block) => textOf(block.text))) || textOf(message.text),
    sources.size ? `Sources: ${[...sources].map((url) => link(domainOf(url), url)).join(", ")}` : "",
    notImported([...new Set(missing)]),
  ]);
  return turn;
}

function parseClaude(raw: Fields, messages: Fields[]): ImportedConversation {
  const nodes = new Map<string, Node>();
  const ids = new Set(messages.map((message) => message.uuid));
  let previous = "";
  for (const [index, message] of messages.entries()) {
    const id = textOf(message.uuid) || `#${index}`;
    const parent = textOf(message.parent_message_uuid);
    // Exports from before 2026 name no parents and list the messages in order. A first message names an all-zero parent.
    const known = ids.has(parent) || parent.startsWith("00000000-");
    nodes.set(id, { id, parent: known ? parent : previous, at: timeOf(message.created_at), message });
    previous = id;
  }
  const documents = new Map<string, ClaudeDocument>();
  const turns = branchOf(nodes, textOf(raw.current_leaf_message_uuid))
    .flatMap((node) => claudeTurn(node, documents) ?? []);
  for (const { title, language, content, turn } of documents.values()) {
    const isProse = language === "md" || language === "markdown" || language === "";
    turn.text = paragraphs([turn.text, `**${title}**`, isProse ? content : fenced(content, language)]);
  }
  return {
    source: "claude",
    id: textOf(raw.uuid),
    title: trimmed(raw.name),
    createdAt: timeOf(raw.created_at),
    updatedAt: timeOf(raw.updated_at),
    turns,
  };
}

// Tools split one answer into several messages; Karui keeps an answer as one.
function joined(turns: ImportedTurn[]): ImportedTurn[] {
  const kept: ImportedTurn[] = [];
  for (const turn of turns) {
    if (!turn.text.trim() && turn.files.length === 0) continue;
    const last = kept.at(-1);
    if (last?.role !== turn.role) {
      kept.push({ ...turn, text: turn.text.trim() });
      continue;
    }
    last.text = paragraphs([last.text, turn.text.trim()]);
    last.files = [...last.files, ...turn.files];
  }
  return kept;
}

/** One conversation of a ChatGPT or Claude export, or null when its shape isn't known. */
export function parseConversation(raw: Fields): ImportedConversation | null {
  let parsed: ImportedConversation | null = null;
  if (isFields(raw.mapping)) parsed = parseChatGpt(raw, raw.mapping);
  else if (Array.isArray(raw.chat_messages)) parsed = parseClaude(raw, listOf(raw.chat_messages));
  if (!parsed?.id) return null;
  return { ...parsed, turns: joined(parsed.turns) };
}
