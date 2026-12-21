import type { ArtifactType } from "@/lib/artifacts/artifacts";
import { parseFields } from "@/lib/core/json";

export type CopiedMention =
  | { kind: "skill"; id: string; source: "user" | "karui"; label: string }
  | { kind: "artifact"; chatId: string; path: string; title: string; type: ArtifactType };

export type CopiedPart = string | CopiedMention;

function isArtifactType(value: unknown): value is ArtifactType {
  return value === "markdown" || value === "html" || value === "code" || value === "slides";
}

export function mentionText(mention: CopiedMention): string {
  return mention.kind === "artifact" ? `@${mention.title}` : mention.label;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function partHtml(part: CopiedPart): string {
  if (typeof part === "string") return escapeHtml(part).replace(/\n/g, "<br>");
  const mention = escapeHtml(JSON.stringify(part));
  const label = escapeHtml(mentionText(part));
  return `<span data-karui-mention="${mention}">${label}</span>`;
}

export function writeMentionClipboard(parts: CopiedPart[]): { text: string; html: string } {
  const text = parts.map((part) => (typeof part === "string" ? part : mentionText(part))).join("");
  const html = parts.map(partHtml).join("");
  return { text, html };
}

// The clipboard may hold HTML from anywhere, so every mention is checked field by field.
function parseMention(value: string): CopiedMention | null {
  const fields = parseFields(value);
  if (!fields) return null;
  if (
    fields.kind === "skill" && typeof fields.id === "string" &&
    (fields.source === "user" || fields.source === "karui") && typeof fields.label === "string"
  ) {
    return { kind: "skill", id: fields.id, source: fields.source, label: fields.label };
  }
  if (
    fields.kind === "artifact" && typeof fields.chatId === "string" && typeof fields.path === "string" &&
    typeof fields.title === "string" && isArtifactType(fields.type)
  ) {
    return { kind: "artifact", chatId: fields.chatId, path: fields.path, title: fields.title, type: fields.type };
  }
  return null;
}

export function readMentionClipboard(html: string): CopiedPart[] | null {
  const parts: CopiedPart[] = [];
  let found = false;

  const visit = (node: Node): void => {
    if (node instanceof HTMLElement && node.dataset.karuiMention !== undefined) {
      const mention = parseMention(node.dataset.karuiMention);
      if (mention) found = true;
      parts.push(mention ?? node.textContent ?? "");
    } else if (node.nodeType === Node.TEXT_NODE) {
      parts.push(node.textContent ?? "");
    } else if (node instanceof HTMLBRElement) {
      parts.push("\n");
    } else {
      node.childNodes.forEach(visit);
    }
  };
  new DOMParser().parseFromString(html, "text/html").body.childNodes.forEach(visit);
  return found ? parts : null;
}
