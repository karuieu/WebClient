export const MEMORY_NOTE_OPEN = "<memory_note>";
export const MEMORY_NOTE_CLOSE = "</memory_note>";

function trailingTagPrefixLen(text: string, tag: string): number {
  const maxLength = Math.min(text.length, tag.length - 1);
  for (let length = maxLength; length > 0; length--) {
    if (text.endsWith(tag.slice(0, length))) return length;
  }
  return 0;
}

// GLM sometimes writes the tag while thinking, too; only the block outside <reasoning> counts.
function indexOutsideReasoning(text: string, tag: string, inReasoning: boolean): number {
  for (let at = text.indexOf(tag); at !== -1; at = text.indexOf(tag, at + 1)) {
    if (!reasoningAt(text, at, inReasoning)) return at;
  }
  return -1;
}

export function createTagFilter(
  open: string,
  close: string,
  emit: (token: string) => void,
  onValue: (value: string) => void,
  maxChars: number,
): { push: (token: string) => void; flush: () => void } {
  let pending = "";
  let done = false;
  let inReasoning = false;
  let tagTail = "";
  const forward = (text: string): void => {
    const seen = tagTail + text;
    inReasoning = reasoningAt(seen, seen.length, inReasoning);
    tagTail = seen.slice(-"</reasoning>".length);
    emit(text);
  };

  const push = (token: string) => {
    if (done) {
      emit(token);
      return;
    }
    pending += token;

    const openIdx = indexOutsideReasoning(pending, open, inReasoning);
    if (openIdx === -1) {
      const hold = trailingTagPrefixLen(pending, open);
      const out = pending.slice(0, pending.length - hold);
      pending = pending.slice(pending.length - hold);
      if (out) forward(out);
      return;
    }

    const closeIdx = pending.indexOf(close, openIdx + open.length);
    if (closeIdx === -1) {
      if (pending.length - openIdx > maxChars) {
        done = true;
        emit(pending);
        pending = "";
        return;
      }

      const out = pending.slice(0, openIdx);
      pending = pending.slice(openIdx);
      if (out) forward(out);
      return;
    }

    const value = pending.slice(openIdx + open.length, closeIdx).trim();
    const rest = pending.slice(0, openIdx) + pending.slice(closeIdx + close.length);
    done = true;
    pending = "";
    if (value) onValue(value);
    if (rest) emit(rest);
  };

  const flush = () => {
    if (pending) {
      emit(pending);
      pending = "";
    }
  };

  return { push, flush };
}

/** Breaks a tag only the app may write, so the model can't pass its own text off as the app's. */
export function createTagBreaker(tag: string, emit: (token: string) => void): { push: (token: string) => void; flush: () => void } {
  let pending = "";
  const release = (hold: number): void => {
    const out = pending.slice(0, pending.length - hold);
    pending = pending.slice(pending.length - hold);
    if (out) emit(out);
  };
  return {
    push: (token) => {
      pending = (pending + token).replaceAll(tag, tag.replace(">", " >"));
      release(trailingTagPrefixLen(pending, tag));
    },
    flush: () => release(0),
  };
}

export function stripMemoryNotes(text: string): string {
  return text.replace(/<memory_note>[\s\S]*?<\/memory_note>/g, "");
}

function reasoningAt(text: string, index: number, initial: boolean): boolean {
  const before = text.slice(0, index);
  const open = before.lastIndexOf("<reasoning>");
  const close = before.lastIndexOf("</reasoning>");
  return open === -1 && close === -1 ? initial : open > close;
}

export function thinkingSince(text: string, since: number | null): number | null {
  if (!reasoningAt(text, text.length, false)) return null;
  return since ?? Date.now();
}

// Older saved answers can hold connector calls written as text: in Karui's <connector_call>, or in GLM's native
// <tool_call>, which can also repeat the connector tag without "<" before its own arguments.
const CONNECTOR_OPENERS = "(?:<(?:connector|tool)_call>\\s*)+(?:connector_call>\\s*)?";
const CONNECTOR_CLOSE = "</(?:connector|tool)_call>";
const COMPLETE_CALL = new RegExp(`${CONNECTOR_OPENERS}\\{[\\s\\S]{0,16000}?\\}\\s*${CONNECTOR_CLOSE}`, "g");
const PARTIAL_CALL = new RegExp(
  `${CONNECTOR_OPENERS}(?=\\{|\\[|c\\d+_|c\\d*$|$)[\\s\\S]*?(?:${CONNECTOR_CLOSE}|$)`,
  "g",
);

// How much of the end is the start of a connector tag, when it is more than ordinary text would be.
function connectorTagTail(text: string): number {
  const tags = [
    ["<connector_call>", "<connector_"],
    ["<tool_call>", "<tool_"],
  ];
  return Math.max(
    ...tags.map(([tag, shortestDistinct]) => {
      const prefixLength = trailingTagPrefixLen(text, tag);
      return prefixLength >= shortestDistinct.length ? prefixLength : 0;
    }),
  );
}

export function stripToolCalls(text: string): string {
  const stripped = text
    .replace(COMPLETE_CALL, "")
    .replace(PARTIAL_CALL, "")
    .replace(new RegExp(CONNECTOR_CLOSE, "g"), "");
  return stripped.slice(0, stripped.length - connectorTagTail(stripped));
}
