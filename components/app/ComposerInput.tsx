"use client";

import * as React from "react";
import {
  type ComposerCodeBlock,
  composerCodeBlocks,
  composerCodeExit,
  type ComposerEdit,
  composerFenceEdit,
  composerLanguage,
  composerLanguageEdit,
} from "@/lib/ui/composerCode";
import { composerLinks } from "@/lib/ui/composerLinks";
import {
  composerListBreak,
  type ComposerListItem,
  composerListItems,
  composerListJoin,
  composerListUnmark,
} from "@/lib/ui/composerLists";
import type { WebLink } from "@/lib/ui/webLinks";
import { skillCommandName } from "@/lib/messages/skillInvocation";
import {
  type CopiedMention,
  type CopiedPart,
  mentionText,
  readMentionClipboard,
  writeMentionClipboard,
} from "@/components/app/mentionClipboard";
import {
  ARTIFACT_KINDS,
  artifactMentionKey,
  type ComposerArtifact,
  type ComposerSkill,
} from "@/components/app/ComposerCommands";

export type TokenItem =
  | { kind: "skill"; skill: ComposerSkill }
  | { kind: "artifact"; artifact: ComposerArtifact };
export type ComposerToken = TokenItem & { at: number };

export type ComposerInputHandle = {
  focus: (at?: number) => void;
  insertToken: (item: TokenItem, start: number, end: number) => void;
  replaceText: (start: number, end: number, text: string) => void;
};

type Caret = { at: number; afterToken: boolean };
type Snapshot = { text: string; tokens: ComposerToken[]; caret: Caret };
type TokenPosition = { id: string; at: number };
type Contents = {
  text: string;
  tokens: TokenPosition[];
  codeBlocks: ComposerCodeBlock[];
  links: WebLink[];
  listItems: Pick<ComposerListItem, "start" | "markerEnd" | "end">[];
};

function tokenId(item: TokenItem): string {
  return item.kind === "skill" ? `skill:${item.skill.id}` : `artifact:${artifactMentionKey(item.artifact)}`;
}

function tokensKey(tokens: TokenPosition[]): string {
  return tokens.map(({ id, at }) => `${at}:${id}`).sort().join("\n");
}

function positions(tokens: ComposerToken[]): TokenPosition[] {
  return tokens.map((token) => ({ id: tokenId(token), at: token.at }));
}

function isToken(node: Node): node is HTMLElement {
  return node instanceof HTMLElement && !!node.dataset.tokenId;
}

function closingFence(block: HTMLElement, hasBody: boolean): string {
  const closing = block.dataset.codeClose ?? "";
  return hasBody && closing && !closing.startsWith("\n") ? "\n" + closing : closing;
}

function readContents(root: Node, partialCodeBlock = false): Contents {
  const result: Contents = { text: "", tokens: [], codeBlocks: [], links: [], listItems: [] };
  const visit = (node: Node): void => {
    if (isToken(node)) {
      result.tokens.push({ id: node.dataset.tokenId ?? "", at: result.text.length });
    } else if (node instanceof HTMLElement && node.dataset.codeOpen !== undefined) {
      const start = result.text.length;
      result.text += node.dataset.codeOpen;
      const bodyStart = result.text.length;
      node.childNodes.forEach(visit);
      const bodyEnd = result.text.length;
      const complete = !partialCodeBlock || node !== root.lastChild;
      if (complete) result.text += closingFence(node, bodyEnd > bodyStart);
      result.codeBlocks.push({ start, bodyStart, bodyEnd, end: result.text.length });
      if (complete && node.hasAttribute("data-code-separator")) result.text += "\n";
    } else if (node instanceof HTMLElement && node.dataset.listItem !== undefined) {
      if (result.text && !result.text.endsWith("\n")) result.text += "\n";
      const start = result.text.length;
      node.childNodes.forEach(visit);
      result.listItems.push({
        start,
        markerEnd: start + Number(node.dataset.listItem),
        end: result.text.length,
      });
      if (node.nextSibling) result.text += "\n";
    } else if (node instanceof HTMLAnchorElement && node.dataset.draftLink !== undefined) {
      const start = result.text.length;
      node.childNodes.forEach(visit);
      result.links.push({ start, end: result.text.length, href: node.getAttribute("href") ?? "" });
    } else if (node.nodeType === Node.TEXT_NODE) {
      result.text += node.textContent ?? "";
    } else if (node instanceof HTMLBRElement) {
      const next = node.nextSibling;
      if (!node.dataset.editorEnd && next && !(next instanceof HTMLBRElement && next.dataset.editorEnd)) {
        result.text += "\n";
      }
    } else {
      const block = node instanceof HTMLElement && (node.tagName === "DIV" || node.tagName === "P");
      if (block && node.previousSibling && !result.text.endsWith("\n")) result.text += "\n";
      node.childNodes.forEach(visit);
      if (block && node.nextSibling && !result.text.endsWith("\n")) result.text += "\n";
    }
  };
  root.childNodes.forEach(visit);
  return result;
}

function readCaret(root: HTMLElement): Caret {
  const selection = window.getSelection();
  let contents: Contents;
  if (!selection?.focusNode || !root.contains(selection.focusNode)) contents = readContents(root);
  else {
    const range = document.createRange();
    range.selectNodeContents(root);
    range.setEnd(selection.focusNode, selection.focusOffset);
    const focus = selection.focusNode instanceof Element
      ? selection.focusNode
      : selection.focusNode.parentElement;
    contents = readContents(range.cloneContents(), !!focus?.closest("[data-code-open]"));
  }
  return { at: contents.text.length, afterToken: contents.tokens.at(-1)?.at === contents.text.length };
}

function codeAtCaret(root: HTMLElement): { selection: Selection; element: HTMLElement } | undefined {
  const selection = window.getSelection();
  if (!selection?.isCollapsed || !selection.focusNode || !root.contains(selection.focusNode)) return;
  const focus = selection.focusNode instanceof Element
    ? selection.focusNode
    : selection.focusNode.parentElement;
  const element = focus?.closest<HTMLElement>("pre[data-code-open]");
  return element ? { selection, element } : undefined;
}

function atCodeEdge(selection: Selection, element: HTMLElement, down: boolean): boolean {
  if (!element.textContent) return true;
  const caret = selection.getRangeAt(0).getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(element);
  const rows = [...range.getClientRects()];
  const edge = down ? rows.at(-1) : rows[0];
  return !!edge && caret.height > 0 && Math.abs(caret.top - edge.top) <= 1;
}

function textPoint(element: HTMLElement, offset: number): [Node, number] {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0;
    if (offset <= length) return [node, offset];
    offset -= length;
  }
  return [element, element.childNodes.length];
}

function textWidth(element: HTMLElement, length: number): number {
  const range = document.createRange();
  range.setStart(element, 0);
  range.setEnd(...textPoint(element, length));
  return range.getBoundingClientRect().width;
}

function canHighlight(): boolean {
  return typeof Highlight !== "undefined" && !!CSS.highlights;
}

function highlightListMarkers(root: HTMLElement): () => void {
  const applied: { key: string; range: Range }[] = [];
  for (const item of root.querySelectorAll<HTMLElement>(":scope > div[data-list-item]")) {
    const indent = Number(item.dataset.listIndent);
    const bullet = item.dataset.listBullet !== undefined;
    const markerEnd = Number(item.dataset.listItem);
    const marks: [string, number, number][] = bullet
      ? [
        ["karui-composer-list-bullet", indent, indent + 1],
        ["karui-composer-list-marker", indent + 1, markerEnd],
      ]
      : [["karui-composer-list-marker", indent, markerEnd]];
    for (const [key, from, to] of marks) {
      const range = document.createRange();
      range.setStart(...textPoint(item, from));
      range.setEnd(...textPoint(item, to));
      let highlight = CSS.highlights.get(key);
      if (!highlight) {
        highlight = new Highlight();
        CSS.highlights.set(key, highlight);
      }
      highlight.add(range);
      applied.push({ key, range });
    }
  }
  return () => {
    for (const { key, range } of applied) {
      const highlight = CSS.highlights.get(key);
      if (!highlight) continue;
      highlight.delete(range);
      if (highlight.size === 0) CSS.highlights.delete(key);
    }
  };
}

function placeTextCaret(range: Range, element: HTMLElement, offset: number): void {
  range.setStart(...textPoint(element, offset));
}

function placeCaret(root: HTMLElement, caret: Caret): void {
  root.focus({ preventScroll: true });
  let left = caret.at;
  const range = document.createRange();
  range.selectNodeContents(root);
  range.collapse(false);
  for (const node of root.childNodes) {
    if (isToken(node)) {
      if (left !== 0) continue;
      if (!caret.afterToken) {
        range.setStartBefore(node);
        break;
      }
      range.setStartAfter(node);
    } else if (node instanceof HTMLElement && node.dataset.codeOpen !== undefined) {
      const opening = node.dataset.codeOpen.length;
      const bodyEnd = opening + readContents(node).text.length;
      if (left < opening) {
        range.setStartBefore(node);
        break;
      }
      if (left <= bodyEnd) {
        placeTextCaret(range, node, left - opening);
        break;
      }
      left -= bodyEnd + closingFence(node, bodyEnd > opening).length;
      if (node.hasAttribute("data-code-separator")) left--;
      if (left < 0) {
        range.setStartAfter(node);
        break;
      }
    } else if (node instanceof HTMLElement && node.dataset.listItem !== undefined) {
      const length = node.textContent?.length ?? 0;
      if (left <= length) {
        placeTextCaret(range, node, left);
        break;
      }
      left -= length + (node.nextSibling ? 1 : 0);
    } else if (node instanceof HTMLAnchorElement && node.dataset.draftLink !== undefined) {
      const length = node.textContent.length;
      if (left <= length) {
        placeTextCaret(range, node, left);
        break;
      }
      left -= length;
    } else if (node.nodeType === Node.TEXT_NODE) {
      const length = node.textContent?.length ?? 0;
      if (left < length || (left === length && !(node.nextSibling && isToken(node.nextSibling)))) {
        range.setStart(node, left);
        break;
      }
      left -= length;
    }
  }
  range.collapse(true);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(range);
  revealCaret(root, range);
}

/** The browser scrolls to the caret only after its own edits, so a caret placed by code is scrolled here. */
function revealCaret(root: HTMLElement, caret: Range): void {
  let rect = caret.getBoundingClientRect();
  if (!rect.height) {
    const { startContainer: container, startOffset: offset } = caret;
    const near = container.childNodes[offset] ?? container.childNodes[offset - 1] ?? container;
    rect = (near instanceof Element ? near : near.parentElement ?? root).getBoundingClientRect();
  }
  const view = root.getBoundingClientRect();
  const style = getComputedStyle(root);
  const below = rect.bottom + parseFloat(style.paddingBottom) - view.bottom;
  const above = view.top + parseFloat(style.paddingTop) - rect.top;
  if (below > 0) root.scrollTop += below;
  else if (above > 0) root.scrollTop -= above;
}

function tokenElement(token: ComposerToken, icons: HTMLElement | null): HTMLElement {
  const element = document.createElement("span");
  element.contentEditable = "false";
  element.dataset.tokenId = tokenId(token);
  element.className =
    "inline-flex max-w-full items-center gap-1 whitespace-nowrap rounded-[4px] bg-link/12 px-1 align-bottom text-link";
  const label = document.createElement("span");
  label.className = "min-w-0 truncate";
  if (token.kind === "artifact") {
    const icon = icons?.querySelector(`[data-kind="${token.artifact.type}"] > svg`)?.cloneNode(true);
    if (icon) element.append(icon);
    label.textContent = token.artifact.title;
  } else {
    label.textContent = skillCommandName(token.skill.name);
  }
  element.append(label);
  return element;
}

function copiedOf(token: ComposerToken): CopiedMention {
  if (token.kind === "skill") {
    return {
      kind: "skill",
      id: token.skill.id,
      source: token.skill.source,
      label: skillCommandName(token.skill.name),
    };
  }
  const { chatId, path, title, type } = token.artifact;
  return { kind: "artifact", chatId, path, title, type };
}

function writeContents(
  root: HTMLElement,
  text: string,
  tokens: ComposerToken[],
  icons: HTMLElement | null,
  blocks: ComposerCodeBlock[],
  links: WebLink[],
  listItems: ComposerListItem[],
): void {
  const fragment = document.createDocumentFragment();

  let nextLink = 0;
  const appendRange = (parent: DocumentFragment | HTMLElement, from: number, to: number): void => {
    if (!(parent instanceof HTMLPreElement)) {
      for (let link = links[nextLink]; link && link.start < to; link = links[++nextLink]) {
        parent.append(document.createTextNode(text.slice(from, link.start)));
        const anchor = document.createElement("a");
        anchor.dataset.draftLink = "";
        anchor.href = link.href;
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";
        anchor.tabIndex = 0;
        anchor.className =
          "cursor-pointer text-link hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-link";
        anchor.textContent = text.slice(link.start, link.end);
        parent.append(anchor);
        from = link.end;
      }
    }
    parent.append(document.createTextNode(text.slice(from, to)));
  };

  let nextToken = 0;
  const appendText = (parent: DocumentFragment | HTMLElement, from: number, to: number): void => {
    for (let token = tokens[nextToken]; token && token.at <= to; token = tokens[++nextToken]) {
      appendRange(parent, from, token.at);
      parent.append(tokenElement(token, icons));
      from = token.at;
    }
    appendRange(parent, from, to);
  };

  let position = 0;
  const appendCode = ({ start, bodyStart, bodyEnd, end }: ComposerCodeBlock): void => {
    const block = document.createElement("pre");
    block.dataset.codeOpen = text.slice(start, bodyStart);
    block.dataset.codeClose = text.slice(bodyEnd, end);
    block.spellcheck = false;
    block.className =
      "my-2 min-h-9 whitespace-pre-wrap rounded-lg bg-surface-2 px-3 py-2 font-mono text-sm leading-relaxed tracking-normal [overflow-wrap:anywhere] data-[code-language]:before:mb-1 data-[code-language]:before:block data-[code-language]:before:select-none data-[code-language]:before:text-xs data-[code-language]:before:text-muted data-[code-language]:before:content-[attr(data-code-language)]";
    appendText(block, bodyStart, bodyEnd);
    fragment.append(block);
    position = end;
    if (text[position] === "\n") {
      block.dataset.codeSeparator = "";
      position++;
    }
  };
  const appendListItem = ({ start, markerStart, markerEnd, end }: ComposerListItem): void => {
    const line = document.createElement("div");
    line.dataset.listItem = String(markerEnd - start);
    line.dataset.listIndent = String(markerStart - start);
    if (canHighlight() && /[-*+]/.test(text[markerStart])) line.dataset.listBullet = "";
    line.className = "relative [[data-list-item]+&]:mt-1.5 data-[list-bullet]:before:absolute data-[list-bullet]:before:left-[var(--list-bullet)] data-[list-bullet]:before:top-[calc(0.5lh-2.5px)] data-[list-bullet]:before:size-[5px] data-[list-bullet]:before:-translate-x-1/2 data-[list-bullet]:before:rounded-full data-[list-bullet]:before:bg-subtle data-[list-bullet]:before:content-['']";
    appendText(line, start, end);
    fragment.append(line);
    position = end + (text[end] === "\n" ? 1 : 0);
  };
  const segments = [
    ...blocks.map((block) => ({ start: block.start, append: () => appendCode(block) })),
    ...listItems.map((item) => ({ start: item.start, append: () => appendListItem(item) })),
  ].sort((a, b) => a.start - b.start);
  for (const segment of segments) {
    appendText(fragment, position, segment.start);
    segment.append();
  }
  if (position < text.length || nextToken < tokens.length) appendText(fragment, position, text.length);
  root.replaceChildren(fragment);
}

function replaceText(
  snapshot: Snapshot,
  start: number,
  end: number,
  insert: string,
  at = start + insert.length,
): Snapshot {
  const tokens = snapshot.tokens.flatMap((token) => {
    if (end <= token.at && !(start === end && end === token.at)) {
      return [{ ...token, at: token.at + insert.length - (end - start) }];
    }
    if (start < token.at && end > token.at) return [];
    return [token];
  });
  return {
    text: snapshot.text.slice(0, start) + insert + snapshot.text.slice(end),
    tokens,
    caret: { at, afterToken: tokens.some((token) => at > token.at || (start === end && start === token.at)) },
  };
}

function spaceAfterTokens(snapshot: Snapshot): Snapshot {
  let { text, tokens, caret } = snapshot;
  for (let i = tokens.length - 1; i >= 0; i--) {
    const at = tokens[i].at;
    if (tokens[i + 1]?.at !== at && (!text[at] || /\s/.test(text[at]))) continue;
    text = text.slice(0, at) + " " + text.slice(at);
    tokens = tokens.map((token, j) => (j > i ? { ...token, at: token.at + 1 } : token));
    if (caret.at > at || (caret.at === at && caret.afterToken)) caret = { ...caret, at: caret.at + 1 };
  }
  return { text, tokens, caret };
}

interface ComposerInputProps extends React.AriaAttributes {
  ref: React.Ref<ComposerInputHandle>;
  value: string;
  tokens: ComposerToken[];
  onChange: (text: string, tokens: ComposerToken[]) => void;
  onCaretChange: (at: number) => void;
  onFocus: () => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void;
  onPaste?: (event: React.ClipboardEvent<HTMLElement>) => void;
  resolveMention?: (mention: CopiedMention) => TokenItem | null;
  autoFocus?: boolean;
  placeholder: string;
}

export function ComposerInput({
  ref,
  value,
  tokens,
  onChange,
  onCaretChange,
  onFocus,
  onKeyDown,
  onPaste,
  resolveMention,
  autoFocus,
  placeholder,
  ...accessibility
}: ComposerInputProps): React.JSX.Element {
  const rootRef = React.useRef<HTMLDivElement>(null);
  const iconsRef = React.useRef<HTMLSpanElement>(null);
  const current = React.useRef<Snapshot>({
    text: value,
    tokens,
    caret: { at: value.length, afterToken: tokens.length > 0 },
  });
  const history = React.useRef<{ past: Snapshot[]; future: Snapshot[] }>({ past: [], future: [] });
  const composition = React.useRef<Snapshot | null>(null);
  const pendingCaret = React.useRef<Caret | null>(null);
  const tokenKey = tokensKey(positions(tokens));

  const commit = (next: Snapshot, record = true): void => {
    const change = composition.current ? next : spaceAfterTokens(next);
    if (change.text !== next.text) pendingCaret.current = change.caret;
    if (record && !composition.current) {
      const changed = change.text !== current.current.text ||
        tokensKey(positions(change.tokens)) !== tokensKey(positions(current.current.tokens));
      if (changed) {
        history.current.past.push(current.current);
        history.current.future = [];
      }
    }
    current.current = change;
    onCaretChange(change.caret.at);
    onChange(change.text, change.tokens);
  };

  const applyEdit = (edit: ComposerEdit, snapshot = current.current): void => {
    const next = replaceText(snapshot, edit.start, edit.end, edit.insert, edit.caretAt);
    pendingCaret.current = next.caret;
    commit(next);
  };

  const deleteLineAfterCode = (root: HTMLElement): boolean => {
    if (!window.getSelection()?.isCollapsed || codeAtCaret(root)) return false;
    const { at } = readCaret(root);
    const { text } = current.current;
    if (text[at - 1] !== "\n") return false;
    let firstBreak = at - 1;
    while (text[firstBreak - 1] === "\n") firstBreak--;
    const block = composerCodeBlocks(text).find(({ end }) => end === firstBreak);
    if (!block) return false;
    if (at > block.end + 1) {
      applyEdit({ start: at - 1, end: at, insert: "", caretAt: at - 1 });
    } else if (at === text.length) {
      applyEdit({ start: at - 1, end: at, insert: "", caretAt: block.bodyEnd });
    } else {
      const caret = {
        at: block.bodyEnd,
        afterToken: current.current.tokens.some((token) => token.at <= block.bodyEnd),
      };
      placeCaret(root, caret);
      current.current = { ...current.current, caret };
      onCaretChange(caret.at);
    }
    return true;
  };

  const listEdit = (root: HTMLElement, inputType: string): ComposerEdit | undefined => {
    if (composition.current || !window.getSelection()?.isCollapsed || codeAtCaret(root)) return;
    const { text, tokens } = current.current;
    const items = composerListItems(text, composerCodeBlocks(text), tokens.map((token) => token.at));
    if (!items.length) return;
    const { at } = readCaret(root);
    if (inputType === "insertParagraph" || inputType === "insertLineBreak") {
      return composerListBreak(text, at, items);
    }
    if (inputType === "deleteContentBackward") {
      return composerListUnmark(at, items) ?? composerListJoin(text, at - 1, items);
    }
    if (inputType === "deleteContentForward") return composerListJoin(text, at, items);
    return undefined;
  };

  const readInput = (typedFence = false): void => {
    const root = rootRef.current;
    if (!root) return;
    const contents = readContents(root);
    const known = new Map(current.current.tokens.map((token) => [tokenId(token), token]));
    const snapshot: Snapshot = {
      text: contents.text,
      tokens: contents.tokens.flatMap(({ id, at }) => {
        const token = known.get(id);
        return token ? [{ ...token, at }] : [];
      }),
      caret: readCaret(root),
    };
    const edit = typedFence && !composition.current &&
      composerFenceEdit(contents.text, snapshot.caret.at, contents.codeBlocks);
    if (edit) applyEdit(edit, snapshot);
    else commit(snapshot);
  };

  const insertText = (text: string): void => {
    const root = rootRef.current;
    const selection = window.getSelection();
    if (!root || !selection?.rangeCount || !selection.focusNode || !root.contains(selection.focusNode)) {
      return;
    }
    const range = selection.getRangeAt(0);
    range.deleteContents();
    const node = document.createTextNode(text);
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
    revealCaret(root, range);
    readInput();
  };

  const copySelection = (event: React.ClipboardEvent<HTMLElement>, cut: boolean): void => {
    const selection = window.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return;
    const contents = readContents(selection.getRangeAt(0).cloneContents());
    if (contents.tokens.length === 0) return;
    const known = new Map(current.current.tokens.map((token) => [tokenId(token), token]));
    const parts: CopiedPart[] = [];
    let from = 0;
    for (const { id, at } of contents.tokens) {
      const token = known.get(id);
      if (!token) continue;
      parts.push(contents.text.slice(from, at), copiedOf(token));
      from = at;
    }
    parts.push(contents.text.slice(from));
    const { text, html } = writeMentionClipboard(parts);
    event.preventDefault();
    event.clipboardData.setData("text/plain", text);
    event.clipboardData.setData("text/html", html);
    if (cut) insertText("");
  };

  const insertParts = (parts: CopiedPart[]): void => {
    insertText("");
    const { text, tokens, caret } = current.current;
    const added: ComposerToken[] = [];
    let inserted = "";
    const taken = (item: TokenItem): boolean =>
      item.kind === "skill"
        ? added.some((token) => token.kind === "skill")
        : [...tokens, ...added].some((token) => tokenId(token) === tokenId(item));
    for (const part of parts) {
      const item = typeof part === "string" ? null : resolveMention?.(part) ?? null;
      if (typeof part === "string") inserted += part;
      else if (!item || taken(item)) inserted += mentionText(part);
      else added.push({ ...item, at: caret.at + inserted.length });
    }
    const kept = added.some((token) => token.kind === "skill")
      ? tokens.filter((token) => token.kind !== "skill")
      : tokens;
    const before = kept.filter((token) => token.at < caret.at || (token.at === caret.at && caret.afterToken));
    const after = kept.filter((token) => !before.includes(token)).map((token) => ({
      ...token,
      at: token.at + inserted.length,
    }));
    const end = caret.at + inserted.length;
    const next = { at: end, afterToken: added.at(-1)?.at === end };
    pendingCaret.current = next;
    commit({
      text: text.slice(0, caret.at) + inserted + text.slice(caret.at),
      tokens: [...before, ...added, ...after],
      caret: next,
    });
  };

  const restoreHistory = (direction: "undo" | "redo"): void => {
    const from = direction === "redo" ? history.current.future : history.current.past;
    const to = direction === "redo" ? history.current.past : history.current.future;
    const next = from.pop();
    if (!next) return;
    to.push(current.current);
    pendingCaret.current = next.caret;
    commit(next, false);
  };

  const removeToken = (token: ComposerToken): void => {
    const caret = { at: token.at, afterToken: false };
    pendingCaret.current = caret;
    commit({
      text: current.current.text,
      tokens: current.current.tokens.filter((other) => other !== token),
      caret,
    });
  };

  React.useImperativeHandle(ref, () => ({
    focus: (at) => {
      const root = rootRef.current;
      if (!root) return;
      const caret = at === undefined
        ? current.current.caret
        : { at, afterToken: current.current.tokens.some((token) => token.at <= at) };
      placeCaret(root, caret);
    },
    insertToken: (item, start, end) => {
      const { text, tokens } = current.current;
      const suffix = text.slice(end);
      const separator = suffix.startsWith(" ") && !tokens.some((token) => token.at === end) ? "" : " ";
      const shift = separator.length - (end - start);
      const kept = tokens
        .filter((token) =>
          !(item.kind === "skill" && token.kind === "skill") && (token.at <= start || token.at >= end)
        )
        .map((token) => (token.at > start ? { ...token, at: token.at + shift } : token));
      const caret = { at: start + 1, afterToken: false };
      pendingCaret.current = caret;
      commit({
        text: text.slice(0, start) + separator + suffix,
        tokens: [
          ...kept.filter((token) => token.at <= start),
          { ...item, at: start },
          ...kept.filter((token) => token.at > start),
        ],
        caret,
      });
    },
    replaceText: (start, end, text) => {
      const next = replaceText(current.current, start, end, text);
      pendingCaret.current = next.caret;
      commit(next);
    },
  }));

  React.useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const contents = readContents(root);
    if (value !== current.current.text || tokenKey !== tokensKey(positions(current.current.tokens))) {
      history.current = { past: [], future: [] };
      current.current = { text: value, tokens, caret: { at: value.length, afterToken: tokens.length > 0 } };
    }
    const tokenAts = tokens.map((token) => token.at);
    const blocks = composerCodeBlocks(value);
    const links = composerLinks(value, blocks, tokenAts);
    const sameBlocks = blocks.length === contents.codeBlocks.length &&
      blocks.every(({ start, bodyStart, bodyEnd, end }, index) => {
        const rendered = contents.codeBlocks[index];
        return start === rendered.start && bodyStart === rendered.bodyStart && bodyEnd === rendered.bodyEnd &&
          end === rendered.end;
      });
    const sameLinks = links.length === contents.links.length && links.every(({ start, end, href }, index) => {
      const rendered = contents.links[index];
      return start === rendered.start && end === rendered.end && href === rendered.href;
    });
    const listItems = composerListItems(value, blocks, tokenAts);
    const sameListItems = listItems.length === contents.listItems.length &&
      listItems.every(({ start, markerEnd, end }, index) => {
        const rendered = contents.listItems[index];
        return start === rendered.start && markerEnd === rendered.markerEnd && end === rendered.end;
      });
    const needsRewrite = contents.text !== value || tokensKey(contents.tokens) !== tokenKey || !sameBlocks ||
      (!composition.current && (!sameLinks || !sameListItems));
    if (needsRewrite) {
      const focused = root.contains(document.activeElement);
      writeContents(root, value, tokens, iconsRef.current, blocks, links, listItems);
      if (focused && !pendingCaret.current) pendingCaret.current = current.current.caret;
    }
    const addTrailingLine = (parent: HTMLElement, needed: boolean): void => {
      const marker = parent.querySelector(":scope > br[data-editor-end]");
      if (marker && marker !== parent.lastChild) marker.remove();
      const last = parent.lastChild;
      if (last instanceof HTMLBRElement) {
        if (needed) last.dataset.editorEnd = "true";
        else last.remove();
      } else if (needed) {
        const line = document.createElement("br");
        line.dataset.editorEnd = "true";
        parent.append(line);
      }
    };
    addTrailingLine(root, value.endsWith("\n") && blocks.at(-1)?.end !== value.length);
    for (const block of root.querySelectorAll<HTMLElement>("pre[data-code-open]")) {
      const body = readContents(block).text;
      const language = composerLanguage(block.dataset.codeOpen ?? "", body);
      if (language) block.dataset.codeLanguage = language;
      else delete block.dataset.codeLanguage;
      addTrailingLine(block, !body || body.endsWith("\n"));
    }
    for (const item of root.querySelectorAll<HTMLElement>(":scope > div[data-list-item]")) {
      const indentLength = Number(item.dataset.listIndent);
      const indent = textWidth(item, indentLength);
      const marker = textWidth(item, Number(item.dataset.listItem));
      const column = indent + Math.max(marker - indent, 1.5 * parseFloat(getComputedStyle(root).fontSize));
      item.style.paddingLeft = `${column}px`;
      item.style.textIndent = `-${marker}px`;
      const bulletCenter = column - marker + (indent + textWidth(item, indentLength + 1)) / 2;
      item.style.setProperty("--list-bullet", `${bulletCenter}px`);
    }
    if (pendingCaret.current !== null) {
      placeCaret(root, pendingCaret.current);
      pendingCaret.current = null;
    }
  });

  React.useLayoutEffect(() => {
    const root = rootRef.current;
    if (root && autoFocus) placeCaret(root, current.current.caret);
  }, [autoFocus]);

  React.useEffect(() => {
    if (typeof Highlight === "undefined" || !CSS.highlights) return;
    const blocks = [...(rootRef.current?.querySelectorAll<HTMLElement>("pre[data-code-language]") ?? [])];
    if (!blocks.length) return;

    let cancelled = false;
    let clear: (() => void) | undefined;
    import("@/lib/ui/composerSyntax").then(({ highlightComposerCode }) => {
      if (!cancelled) clear = highlightComposerCode(blocks);
    });
    return () => {
      cancelled = true;
      clear?.();
    };
  }, [value, tokenKey]);

  React.useEffect(() => {
    const root = rootRef.current;
    if (!root || !canHighlight()) return;
    return highlightListMarkers(root);
  }, [value, tokenKey]);

  React.useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const beforeInput = (event: InputEvent): void => {
      const edit = listEdit(root, event.inputType);
      if (edit) {
        event.preventDefault();
        applyEdit(edit);
      } else if (event.inputType === "insertParagraph" || event.inputType === "insertLineBreak") {
        event.preventDefault();
        insertText("\n");
      } else if (event.inputType === "deleteContentBackward" && deleteLineAfterCode(root)) {
        event.preventDefault();
      } else if (event.inputType === "historyUndo" || event.inputType === "historyRedo") {
        event.preventDefault();
        restoreHistory(event.inputType === "historyRedo" ? "redo" : "undo");
      } else if (event.inputType.startsWith("format")) event.preventDefault();
    };
    root.addEventListener("beforeinput", beforeInput);
    return () => root.removeEventListener("beforeinput", beforeInput);
  });

  const updateCaret = (): void => {
    const root = rootRef.current;
    if (!root) return;
    const caret = readCaret(root);
    current.current = { ...current.current, caret };
    onCaretChange(caret.at);
  };

  const handleCodeKey = (event: React.KeyboardEvent<HTMLElement>): void => {
    const root = rootRef.current;
    if (!root || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const key = event.key;
    if (key !== "ArrowDown" && key !== "ArrowUp" && key !== "Enter") return;
    const focus = codeAtCaret(root);
    if (!focus) return;
    const at = readCaret(root).at;
    const blocks = composerCodeBlocks(value);
    const block = blocks.find(({ bodyStart, bodyEnd }) => at >= bodyStart && at <= bodyEnd);
    if (!block) return;
    let edit: ComposerEdit | undefined;
    if (key === "Enter") {
      edit = composerLanguageEdit(value, block, at);
    } else {
      const down = key === "ArrowDown";
      if (
        at === (down ? block.bodyEnd : block.bodyStart) || atCodeEdge(focus.selection, focus.element, down)
      ) {
        edit = composerCodeExit(value, block, down);
      }
    }
    if (edit) {
      event.preventDefault();
      applyEdit(edit);
    }
  };

  const handleInput = (event: React.FormEvent<HTMLDivElement>): void => {
    const input = event.nativeEvent;
    const typedFence = input instanceof InputEvent && input.inputType === "insertText" &&
      !!input.data?.endsWith("`");
    readInput(typedFence);
  };

  const handleClick = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (event.target instanceof Element) {
      const link = event.target.closest<HTMLAnchorElement>("a[data-draft-link]");
      if (link) {
        event.preventDefault();
        if (window.getSelection()?.isCollapsed) window.open(link.href, "_blank", "noopener,noreferrer");
      }
    }
    updateCaret();
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLDivElement>): void => {
    onPaste?.(event);
    if (event.defaultPrevented) return;
    event.preventDefault();
    const html = event.clipboardData.getData("text/html");
    const parts = html ? readMentionClipboard(html) : null;
    if (parts) insertParts(parts);
    else insertText(event.clipboardData.getData("text/plain"));
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.nativeEvent.isComposing) return;

    if (
      event.key === "Enter" && event.target instanceof HTMLAnchorElement &&
      event.target.dataset.draftLink !== undefined
    ) {
      event.preventDefault();
      window.open(event.target.href, "_blank", "noopener,noreferrer");
      return;
    }

    const shortcutKey = event.key.toLowerCase();
    if ((event.metaKey || event.ctrlKey) && (shortcutKey === "z" || shortcutKey === "y")) {
      event.preventDefault();
      restoreHistory(event.shiftKey || shortcutKey === "y" ? "redo" : "undo");
      return;
    }

    if (event.key === "Backspace" && rootRef.current && window.getSelection()?.isCollapsed) {
      const at = readCaret(rootRef.current).at;
      const block = composerCodeBlocks(value).find(({ bodyStart }) => bodyStart === at);
      if (block) {
        event.preventDefault();
        const body = value.slice(block.bodyStart, block.bodyEnd);
        const next = replaceText(current.current, block.start, block.end, body, block.start);
        pendingCaret.current = next.caret;
        commit(next);
        return;
      }
    }

    if (
      rootRef.current && window.getSelection()?.isCollapsed &&
      (event.key === "Backspace" || event.key === "Delete")
    ) {
      const caret = readCaret(rootRef.current);
      const tokensAtCaret = current.current.tokens.filter((token) => token.at === caret.at);
      const token = event.key === "Backspace"
        ? caret.afterToken && tokensAtCaret.at(-1)
        : !caret.afterToken && tokensAtCaret[0];
      if (token) {
        event.preventDefault();
        removeToken(token);
        return;
      }
    }

    handleCodeKey(event);
    if (!event.defaultPrevented) onKeyDown(event);
  };

  return (
    <>
      <div
        {...accessibility}
        id="composer-input"
        ref={rootRef}
        role="textbox"
        tabIndex={0}
        contentEditable
        spellCheck
        data-focus="within"
        data-empty={!value && !tokens.length ? "true" : undefined}
        data-placeholder={placeholder}
        aria-multiline="true"
        aria-placeholder={placeholder}
        onInput={handleInput}
        onCompositionStart={() => {
          composition.current = current.current;
        }}
        onCompositionEnd={() => {
          const before = composition.current;
          composition.current = null;
          if (before) current.current = before;
          readInput();
        }}
        onFocus={onFocus}
        onClick={handleClick}
        onKeyUp={updateCaret}
        onMouseUp={updateCaret}
        onCopy={(event) => copySelection(event, false)}
        onCut={(event) => copySelection(event, true)}
        onPaste={handlePaste}
        onKeyDown={handleKeyDown}
        className="thin-scrollbar mr-1.5 mt-2 max-h-[40vh] min-h-12 overflow-y-auto whitespace-pre-wrap break-words pb-2 pl-5 pr-3.5 pt-2 text-[1.0625rem] leading-relaxed tracking-[-0.01em] text-fg outline-none [overflow-wrap:anywhere] data-[empty=true]:not-focus-within:before:pointer-events-none data-[empty=true]:not-focus-within:before:text-muted data-[empty=true]:not-focus-within:before:content-[attr(data-placeholder)]"
      />
      <span ref={iconsRef} hidden>
        {Object.entries(ARTIFACT_KINDS).map(([type, { icon: Icon }]) => (
          <span key={type} data-kind={type}>
            <Icon className="size-[0.9em]" />
          </span>
        ))}
      </span>
    </>
  );
}
