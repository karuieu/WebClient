import { parseArtifacts } from "@/lib/artifacts/artifacts";
import { parseSkillDrafts } from "@/lib/chat/skills";
import { parseQuestions } from "@/lib/messages/questions";
import { parseMessageBlocks } from "@/lib/messages/messageBlocks";
import { splitQuote } from "@/lib/messages/quote";
import { parseMessageContent } from "@/lib/messages/vision";

type TextRange = readonly [number, number];
export type MarkedText = { text: string; ranges: TextRange[] };

// Everything runs on decrypted text in memory; nothing here touches the network or storage.

const SPECIAL: Record<string, string> = {
  ł: "l",
  Ł: "l",
  ø: "o",
  Ø: "o",
  đ: "d",
  Đ: "d",
  ß: "s",
  æ: "a",
  Æ: "a",
  œ: "o",
  Œ: "o",
  ı: "i",
};

export function fold(text: string): string {
  const folded = new Array<string>(text.length);
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char < "\u0080") {
      folded[i] = char.toLowerCase();
    } else {
      folded[i] = SPECIAL[char] ?? char.normalize("NFD")[0].toLowerCase()[0];
    }
  }
  return folded.join("");
}

export function searchTerms(query: string): string[] {
  return [...new Set(fold(query).split(/\s+/).filter(Boolean))];
}

export function matchesAll(folded: string, terms: string[]): boolean {
  return terms.length > 0 && terms.every((term) => folded.includes(term));
}

export function findRanges(folded: string, terms: string[], limit = 50): TextRange[] {
  const spans: [number, number][] = [];
  for (const term of terms) {
    let index = folded.indexOf(term);
    while (index >= 0 && spans.length < limit) {
      spans.push([index, index + term.length]);
      index = folded.indexOf(term, index + term.length);
    }
  }
  spans.sort((a, b) => a[0] - b[0]);

  const merged: [number, number][] = [];
  for (const span of spans) {
    const last = merged[merged.length - 1];
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
    else merged.push(span);
  }
  return merged;
}

export function marked(text: string, terms: string[]): MarkedText {
  return { text, ranges: findRanges(fold(text), terms) };
}

const CONTEXT = 40;
const WINDOW = 200;

export function snippet(text: string, terms: string[], folded = fold(text)): MarkedText {
  const hits = terms.map((term) => folded.indexOf(term)).filter((index) => index >= 0);
  const first = hits.length ? Math.min(...hits) : 0;
  let start = Math.max(0, first - CONTEXT);
  const space = text.slice(start, first).search(/\s/);
  if (start > 0 && space >= 0) start += space + 1;

  const end = Math.min(text.length, start + WINDOW);
  const clean = text
    .slice(start, end)
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|__|~~|`+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const prefix = start > 0 ? "…" : "";
  const suffix = end < text.length ? "…" : "";
  return marked(prefix + clean + suffix, terms);
}

export function messageSearchText(role: "user" | "assistant", content: string): string {
  if (role === "user") {
    const parsed = parseMessageContent(content);
    return [splitQuote(parsed.text).text, ...[...parsed.files, ...(parsed.dataFiles ?? [])].map((file) => file.name)]
      .filter(Boolean)
      .join("\n");
  }

  const { artifacts, text } = parseArtifacts(content);
  const { drafts, text: withoutDrafts } = parseSkillDrafts(parseMessageBlocks(text).answer);
  const { questions, text: answer } = parseQuestions(withoutDrafts);
  return [
    answer,
    ...artifacts.map((artifact) => artifact.title),
    ...drafts.map((draft) => draft.name),
    ...questions.map((question) => question.question),
  ]
    .filter(Boolean)
    .join("\n");
}
