import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { defaultTreeAdapter, type DefaultTreeAdapterMap, parse, parseFragment, serializeOuter } from "parse5";
import { accountSettingKey } from "@/lib/account/session";
import { remarkRunOnList } from "@/lib/ui/remarkRunOnList";
import { remarkSubSup } from "@/lib/ui/remarkSubSup";
import { codeFileLanguage, type CodeLanguage, PLAIN_TEXT } from "@/lib/ui/codeLanguages";

const STORAGE_KEY = "karui_artifacts";
const DEFAULT = true;

export function getArtifactsEnabled(): boolean {
  if (typeof window === "undefined") return DEFAULT;
  try {
    const raw = window.localStorage.getItem(accountSettingKey(STORAGE_KEY));
    if (raw === null) return DEFAULT;
    return raw === "1";
  } catch {
    return DEFAULT;
  }
}

export function setArtifactsEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(accountSettingKey(STORAGE_KEY), enabled ? "1" : "0");
  } catch {}
}

export type ArtifactType = "markdown" | "html" | "code" | "slides";

const SAVED = ["created", "updated", "edited", "failed"] as const;
type SavedAs = (typeof SAVED)[number];

export interface Artifact {
  title: string;
  type: ArtifactType;
  content: string;
  edit?: boolean;
  path?: string;
  saved?: SavedAs;
  reason?: string;
  changes?: number;
  streaming?: boolean;
}

function extensionOf(path: string): string {
  const dot = path.lastIndexOf(".");
  return dot === -1 ? "" : path.slice(dot + 1).toLowerCase();
}

export function artifactTypeOf(path: string): ArtifactType | null {
  if (path.toLowerCase().endsWith(SLIDES_EXTENSION)) return "slides";
  const ext = extensionOf(path);
  if (ext === "md" || ext === "markdown") return "markdown";
  if (ext === "html" || ext === "htm") return "html";
  return codeFileLanguage(ext) ? "code" : null;
}

export function codeLanguageOf(path: string | undefined): CodeLanguage {
  return codeFileLanguage(extensionOf(path ?? "")) ?? PLAIN_TEXT;
}

const DEFAULT_TITLE = "Document";
const ARTIFACT_BLOCK = /<artifact\b([^>]*)>([\s\S]*?)<\/artifact>/g;
// The whole tag name, so blocks such as <artifacts_read> never read as an unclosed artifact.
const OPEN_TAG = /<artifact(?!\w)/;

export function tagAttr(raw: string, name: string): string {
  const match = new RegExp(`${name}\\s*=\\s*"([^"]*)"`, "i").exec(raw);
  if (!match) return "";
  return match[1]
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .trim();
}

function typeOf(attr: string): ArtifactType {
  const type = attr.toLowerCase();
  return type === "markdown" || type === "code" || type === "slides" ? type : "html";
}

// Models wrap code in a Markdown fence out of habit; the fence isn't part of the file.
const CODE_FENCE = /^```[\w+#.-]*[^\S\n]*\n([\s\S]*?)\n?```$/;

function fromTag(rawAttrs: string, content: string): Artifact {
  const saved = SAVED.find((s) => s === tagAttr(rawAttrs, "saved"));
  const type = typeOf(tagAttr(rawAttrs, "type"));
  return {
    title: tagAttr(rawAttrs, "title") || DEFAULT_TITLE,
    type,
    content: type === "code" ? content.replace(CODE_FENCE, "$1") : content,
    edit: tagAttr(rawAttrs, "mode").toLowerCase() === "edit" || undefined,
    path: tagAttr(rawAttrs, "path") || undefined,
    saved,
    reason: tagAttr(rawAttrs, "reason") || undefined,
    changes: Number(tagAttr(rawAttrs, "changes")) || undefined,
  };
}

type EditPair = { old: string; new: string };

export function editPairs(content: string): EditPair[] {
  const matches = content.matchAll(/<old>([\s\S]*?)<\/old>\s*<new>([\s\S]*?)<\/new>/g);
  return [...matches].map((match) => ({ old: match[1], new: match[2] }));
}

function withoutEdgeBreaks(pair: EditPair): EditPair {
  return { old: pair.old.replace(/^\n|\n$/g, ""), new: pair.new.replace(/^\n|\n$/g, "") };
}

const occurrences = (text: string, part: string) => text.split(part).length - 1;

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Models quote fragments with drifting whitespace; outside code, words must appear once in order. */
function looseRange(text: string, old: string): { start: number; end: number } | null {
  const words = old.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const matches = [...text.matchAll(new RegExp(words.map(escapeRegExp).join("\\s+"), "g"))];
  if (matches.length !== 1) return null;
  return { start: matches[0].index, end: matches[0].index + matches[0][0].length };
}

function applyEdit(text: string, pair: EditPair, loose: boolean): string | null {
  const fit = [pair, withoutEdgeBreaks(pair)].find((p) => p.old && occurrences(text, p.old) === 1);
  if (fit) return text.replace(fit.old, () => fit.new);
  const range = loose ? looseRange(text, pair.old) : null;
  if (!range) return null;
  return text.slice(0, range.start) + withoutEdgeBreaks(pair).new + text.slice(range.end);
}

/** All pairs or none: each old must appear exactly once; loose ignores whitespace except in code. */
export function applyEdits(
  text: string,
  pairs: EditPair[],
  { loose = false }: { loose?: boolean } = {},
): string | null {
  if (pairs.length === 0) return null;
  let out: string | null = text;
  for (const pair of pairs) {
    out = applyEdit(out, pair, loose);
    if (out === null) return null;
  }
  return out;
}

export type BlockWrite =
  | { kind: "write"; path: string; content: string; existed: boolean; changes?: number }
  | { kind: "merged" }
  | { kind: "failed"; path?: string; reason: string };

type ArtifactWrite = Extract<BlockWrite, { kind: "write" }>;

const TEXT_NOT_FOUND = "the text to replace wasn't found";
const SHORTENED = "the note was shortened instead of written out";
const CODE_SHORTENED = "the code was shortened instead of written out";

// A line such as "… full content …", "...rest unchanged..." or "<!-- ... -->" stands for text the model left
// out. In code a bare "..." is real (Python's Ellipsis, stubs), so only a comment with words after the dots
// counts.
const PLACEHOLDER_LINE = /^[\s[(<!-]*(?:\.{3}|…)[^.…\n]{0,40}(?:\.{3}|…)?[\s\])>-]*$/m;
const CODE_PLACEHOLDER_LINE = /^\s*(?:#|\/\/|\/\*|--|<!--)\s*(?:\.{3}|…)\s*\p{L}[^\n]{0,60}$/mu;

function hasPlaceholder(artifact: Artifact): boolean {
  if (artifact.type === "code") return CODE_PLACEHOLDER_LINE.test(artifact.content);
  const files = artifact.type === "html" ? siteFiles(artifact.content) : null;
  if (!files) return PLACEHOLDER_LINE.test(artifact.content);
  return (
    PLACEHOLDER_LINE.test(files["index.html"]) ||
    CODE_PLACEHOLDER_LINE.test(files["style.css"] + "\n" + files["script.js"])
  );
}

/** A rewrite of an existing file that leaves its text out: it would wipe the file, so it is refused. */
function isShortened(artifact: Artifact, current: string | undefined): boolean {
  return hasPlaceholder(artifact) && (current === undefined || artifact.content.length < current.length);
}

export function planWrites(
  closed: Artifact[],
  files: ReadonlyMap<string, string | undefined>,
  missing: string,
): BlockWrite[] {
  const writes: BlockWrite[] = [];
  const lastWrite = new Map<string, number>();
  const taken = new Set(files.keys());
  for (const artifact of closed) {
    const target = artifact.path ? artifactPath(artifact) : undefined;
    const at = target === undefined ? undefined : lastWrite.get(target);
    const before = at === undefined ? undefined : (writes[at] as ArtifactWrite);
    const existing = target !== undefined && (before !== undefined || files.has(target));
    let write: ArtifactWrite;

    if (artifact.edit) {
      if (target === undefined || !existing) {
        writes.push({ kind: "failed", reason: missing });
        continue;
      }
      const pairs = editPairs(artifact.content);
      const base = before ? before.content : files.get(target);
      const edited = base === undefined ? null : applyEdits(base, pairs, { loose: artifact.type !== "code" });
      if (edited === null) {
        writes.push({ kind: "failed", path: target, reason: TEXT_NOT_FOUND });
        continue;
      }
      let changes: number | undefined;
      if (!before) changes = pairs.length;
      else if (before.changes !== undefined) changes = before.changes + pairs.length;
      write = { kind: "write", path: target, content: edited, existed: before?.existed ?? true, changes };
    } else {
      if (existing && isShortened(artifact, before ? before.content : files.get(target))) {
        const reason = artifact.type === "code" ? CODE_SHORTENED : SHORTENED;
        writes.push({ kind: "failed", path: target, reason });
        continue;
      }
      const path = existing ? target : libraryPath(artifact, taken);
      write = { kind: "write", path, content: artifact.content, existed: before?.existed ?? files.has(path) };
    }

    if (at !== undefined) writes[at] = { kind: "merged" };
    taken.add(write.path);
    lastWrite.set(write.path, writes.length);
    writes.push(write);
  }

  return writes;
}

export function parseArtifacts(content: string): { artifacts: Artifact[]; text: string } {
  const artifacts: Artifact[] = [];

  let text = content.replace(ARTIFACT_BLOCK, (_, rawAttrs: string, inner: string) => {
    artifacts.push(fromTag(rawAttrs, inner.trim()));
    return "";
  });

  const openIdx = text.search(OPEN_TAG);
  if (openIdx !== -1) {
    const rest = text.slice(openIdx);
    const gt = rest.indexOf(">");
    const rawAttrs = gt === -1 ? "" : rest.slice("<artifact".length, gt);
    const inner = gt === -1 ? "" : rest.slice(gt + 1);
    artifacts.push({ ...fromTag(rawAttrs, inner), streaming: true });
    text = text.slice(0, openIdx);
  }

  return { artifacts, text: text.trim() };
}

export function setArtifactAttrs(
  content: string,
  attrs: (Record<string, string | null> | null)[],
  bodies: (string | null | undefined)[] = [],
): string {
  let index = 0;
  return content.replace(ARTIFACT_BLOCK, (block, rawAttrs: string, inner: string) => {
    const body = bodies[index];
    const changes = attrs[index++];
    if (body === null) return "";
    if (!changes && body === undefined) return block;

    let next = rawAttrs;
    for (const [name, value] of Object.entries(changes ?? {})) {
      const existing = new RegExp(`\\s${name}\\s*=\\s*"[^"]*"`, "i");
      if (value === null) next = next.replace(existing, "");
      else if (existing.test(next)) next = next.replace(existing, ` ${name}="${escapeHtml(value)}"`);
      else next = `${next} ${name}="${escapeHtml(value)}"`;
    }
    return `<artifact${next}>${body === undefined ? inner : `\n${body}\n`}</artifact>`;
  });
}

const FRAGMENT_STYLES = `
  :root { color-scheme: light; }
  body {
    max-width: 680px; margin: 0 auto; padding: 40px 32px;
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    font-size: 15px; line-height: 1.65; color: #1a1a1a; background: #ffffff;
  }
  h1, h2, h3 { line-height: 1.25; letter-spacing: -0.01em; }
  h1 { font-size: 1.75em; margin: 0 0 0.6em; }
  h2 { font-size: 1.25em; margin: 1.6em 0 0.5em; }
  h3 { font-size: 1.05em; margin: 1.4em 0 0.4em; }
  p, ul, ol, table, pre, blockquote { margin: 0 0 1em; }
  li { margin: 0.25em 0; }
  .contains-task-list { list-style: none; padding-left: 0.25em; }
  .task-list-item input { margin: 0 0.5em 0 0; }
  a { color: inherit; }
  img, table { max-width: 100%; }
  table { border-collapse: collapse; width: 100%; font-size: 0.95em; }
  th, td { border-bottom: 1px solid #e5e5ea; padding: 8px 12px 8px 0; text-align: left; vertical-align: top; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; background: #f2f2f4; border-radius: 4px; padding: 0.1em 0.3em; }
  pre { background: #f5f5f7; border-radius: 8px; padding: 12px 14px; overflow-x: auto; }
  pre code { background: none; padding: 0; }
  blockquote { margin-left: 0; padding-left: 1em; border-left: 3px solid #e5e5ea; color: #555; }
  hr { border: 0; border-top: 1px solid #e5e5ea; margin: 2em 0; }
  @media (max-width: 640px) { body { padding: 20px 16px; font-size: 16px; } table { display: block; overflow-x: auto; } }
  @media print { body { max-width: none; padding: 0; } }
`;

const NOTE_STYLES = `
  :root { color-scheme: light dark; }
  body { color: light-dark(#1d1d1f, #f5f5f7); background: transparent; }
  th, td, blockquote, hr { border-color: light-dark(rgb(0 0 0 / 0.08), rgb(255 255 255 / 0.1)); }
  code, pre { background: light-dark(#ececef, #1c1c1e); }
  blockquote { color: light-dark(#6e6e73, #a1a1a6); }
  @media print { :root { color-scheme: light; } }
`;

const VIEWPORT_META = `<meta name="viewport" content="width=device-width, initial-scale=1">`;

const MOBILE_GUARD_STYLES = `
  @media (max-width: 640px) {
    html, body { max-width: 100%; overflow-x: clip; }
    body { overflow-wrap: break-word; word-break: break-word; }
    img, svg, video, canvas, iframe { max-width: 100%; height: auto; }
    table, pre { max-width: 100%; overflow-x: auto; display: block; }
  }
`;

/** Removes active content as defense in depth; sandboxing and the document CSP enforce the rest. */
function stripActiveContent(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<script\b[^>]*\/?>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/((?:href|src|action|formaction|xlink:href)\s*=\s*["']?)\s*javascript:[^"'>\s]*/gi, "$1#");
}

const NO_SCRIPTS_CSP =
  `<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'">`;

/** Raw HTML in a note stays text, except <sub>/<sup>: a note can't carry markup of its own. */
function markdownToHtml(markdown: string): string {
  return renderToStaticMarkup(
    createElement(Markdown, { remarkPlugins: [remarkGfm, remarkRunOnList, remarkSubSup] }, markdown),
  );
}

function bodyHtml(artifact: Pick<Artifact, "type" | "content">): string {
  const html = artifact.type === "markdown" ? markdownToHtml(artifact.content) : artifact.content;
  return stripActiveContent(html);
}

const SITE_FILES = ["index.html", "style.css", "script.js"] as const;
export type SiteFile = (typeof SITE_FILES)[number];
type SiteFiles = Record<SiteFile, string>;

const FILE_BLOCK = /<file\s+name="([^"]+)"\s*>\n?([\s\S]*?)\n?<\/file>/g;

function isSiteFile(name: string): name is SiteFile {
  return (SITE_FILES as readonly string[]).includes(name);
}

export function siteFiles(content: string): SiteFiles | null {
  const files: SiteFiles = { "index.html": "", "style.css": "", "script.js": "" };
  let found = false;
  for (const [, name, text] of content.matchAll(FILE_BLOCK)) {
    if (!isSiteFile(name)) continue;
    files[name] = text;
    found = true;
  }
  return found ? files : null;
}

export function withSiteFile(content: string, name: SiteFile, text: string): string {
  const block = `<file name="${name}">\n${text}\n</file>`;
  let replaced = false;
  const next = content.replace(FILE_BLOCK, (whole: string, blockName: string) => {
    if (blockName !== name) return whole;
    replaced = true;
    return block;
  });
  return replaced ? next : `${content}\n${block}`;
}

// WebRTC isn't covered by CSP, so it is the one way out a script would still have. A new frame has it again. The
// web app stops that frame's script by keeping the nonce from the page (KEEP_NONCE) and the iOS app gives the page no
// way into its frames, but a downloaded page can still get it back.
const NO_WEBRTC = "for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCIceCandidate', 'RTCSessionDescription']) delete window[name];";

// The web app's own policy, which the frame inherits, runs only scripts with its nonce. A page that knows the nonce
// could put it on a script in a nested srcdoc frame, where WebRTC is back. So the markup carries it only on this
// first script, which takes it off itself and gives it to the page's scripts as a property that reads empty: to
// parsed ones when the observer runs, which is before each of them does, and to the ones a script makes at once.
const KEEP_NONCE = `
  const { apply } = Reflect;
  const { nonce } = document.currentScript;
  document.currentScript.removeAttribute("nonce");
  const [allowHtml, allowSvg] = [HTMLElement, SVGElement, MathMLElement].map(({ prototype }) => {
    const { set } = Object.getOwnPropertyDescriptor(prototype, "nonce");
    Object.defineProperty(prototype, "nonce", { configurable: false, get: () => "", set(value) { apply(set, this, [value]); } });
    return (element) => apply(set, element, [nonce]);
  });
  const allow = (node) => {
    if (node instanceof HTMLScriptElement) allowHtml(node);
    else if (node instanceof SVGScriptElement) allowSvg(node);
  };
  new MutationObserver((changes) => {
    for (const { addedNodes } of changes) addedNodes.forEach(allow);
  }).observe(document, { childList: true, subtree: true });
  const allowMade = (made) => {
    allow(made);
    made.querySelectorAll?.("script").forEach(allow);
    return made;
  };
  for (const [prototype, names] of [
    [Document.prototype, ["createElement", "createElementNS", "importNode"]],
    [Node.prototype, ["cloneNode"]],
    [Range.prototype, ["createContextualFragment"]],
  ]) {
    for (const name of names) {
      const make = prototype[name];
      prototype[name] = function (...args) { return allowMade(apply(make, this, args)); };
    }
  }
  const { get: templateContent } = Object.getOwnPropertyDescriptor(HTMLTemplateElement.prototype, "content");
  Object.defineProperty(HTMLTemplateElement.prototype, "content", { get() { return allowMade(apply(templateContent, this, [])); } });
  Object.defineProperty(SecurityPolicyViolationEvent.prototype, "originalPolicy", { configurable: false, get: () => "" });
  delete window.ReportingObserver;
`;

// The inherited policy blocks on… attributes because they can't carry its nonce. This runs each one as a script that
// can, with the names an attribute's code can use.
const ATTRIBUTE_HANDLERS = `
  const names = [];
  for (const name in document.createElement("body")) if (name.startsWith("on")) names.push(name);
  const selector = names.map((name) => "[" + name + "]").join();
  const bind = (element, name) => {
    const code = element.getAttribute(name);
    if (code === null) return;
    const script = document.createElement("script");
    script.textContent = "document.currentScript.handler = function (event) { with (document) with (this.form || {}) with (this) {\\n" + code + "\\n} }";
    document.head.append(script);
    script.remove();
    element[name] = script.handler;
  };
  const bound = new WeakSet();
  const bindAll = (element) => {
    if (bound.has(element)) return;
    bound.add(element);
    for (const name of names) bind(element, name);
  };
  new MutationObserver((changes) => {
    for (const { type, target, attributeName, addedNodes } of changes) {
      if (type === "attributes") bind(target, attributeName);
      for (const node of addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.matches(selector)) bindAll(node);
        node.querySelectorAll(selector).forEach(bindAll);
      }
    }
  }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: names });
`;

function firstScript(nonce: string | undefined, afterNonce = ""): string {
  return nonce ? `<script nonce="${nonce}">{${NO_WEBRTC}${KEEP_NONCE}${afterNonce}}</script>` : `<script>${NO_WEBRTC}</script>`;
}

// Running scripts are 'unsafe-inline' and never a nonce: a nonce would also let a script that reads it load from
// any address. In the web app's frame the inherited policy still asks for the nonce. CSP doesn't stop a page from
// navigating away; the app's frame-src and the phones' web views do, and a downloaded page has neither.
function siteCsp(scriptSrc: "'none'" | "'unsafe-inline'"): string {
  return (
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${scriptSrc}; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'">`
  );
}

// A file's text can't close the tag it is inlined in.
function inlined(text: string): string {
  return text.replace(/<\/(script|style)/gi, "<\\/$1");
}

function beforeClose(html: string, tag: string, text: string): string {
  const close = new RegExp(`</${tag}\\s*>`, "i");
  return close.test(html) ? html.replace(close, (match) => text + match) : html + text;
}

/** index.html with style.css inlined, script.js only with run; its CSP lets nothing load or leave. */
export function composeSite(files: SiteFiles, run?: { nonce?: string }): string {
  const html = stripActiveContent(files["index.html"])
    .replace(/<link\b[^>]*>/gi, "")
    .replace(/^\s*<!doctype[^>]*>/i, "");
  const viewport = /<meta[^>]+name\s*=\s*["']?viewport/i.test(html) ? "" : VIEWPORT_META;
  const head = `<meta charset="utf-8">${viewport}`;
  const styles = `<style>${inlined(files["style.css"])}</style><style>${MOBILE_GUARD_STYLES}</style>`;
  const scripts = run ? `${firstScript(run.nonce)}<script>${inlined(files["script.js"])}</script>` : "";
  const body = beforeClose(beforeClose(html, "head", styles), "body", scripts);
  return `<!doctype html>${siteCsp(run ? "'unsafe-inline'" : "'none'")}${head}${body}`;
}

type HtmlNode = DefaultTreeAdapterMap["childNode"];
type HtmlElement = DefaultTreeAdapterMap["element"];

function isHtmlElement(node: HtmlNode): node is HtmlElement {
  return "tagName" in node;
}

function htmlAttribute(element: HtmlElement, name: string): string | undefined {
  return element.attrs.find((attr) => attr.name === name)?.value;
}

function elementsIn(parent: DefaultTreeAdapterMap["parentNode"]): HtmlElement[] {
  return parent.childNodes.filter(isHtmlElement).flatMap((element) => [element, ...elementsIn(element)]);
}

/** Whether the artifact does something once opened. One that doesn't stays in the frame that can be printed. */
export function runsScript({ type, content }: Pick<Artifact, "type" | "content">): boolean {
  if (type !== "html") return false;
  if (siteFiles(content)) return true;
  return elementsIn(parse(content)).some(
    ({ tagName, attrs }) => tagName === "script" || attrs.some(({ name }) => name.startsWith("on")),
  );
}

/** A site with its scripts, for a frame without the app's origin; its CSP lets nothing load. */
export function runningPage(
  { title, content }: Pick<Artifact, "title" | "content">,
  { nonce }: { nonce?: string } = {},
): string {
  const files = siteFiles(content);
  if (files) return composeSite(files, { nonce });

  const page = parse(content);
  const elements = elementsIn(page);
  for (const element of elements) {
    if (element.tagName === "link") defaultTreeAdapter.detachNode(element);
  }
  const guard = parseFragment(`<style>${MOBILE_GUARD_STYLES}</style>`);
  elements.find(({ tagName }) => tagName === "head")?.childNodes.push(...guard.childNodes);

  const hasViewport = elements.some(
    (element) => element.tagName === "meta" && htmlAttribute(element, "name")?.toLowerCase() === "viewport",
  );
  const viewport = hasViewport ? "" : VIEWPORT_META;
  const fragmentHead = isWholeDocument(stripActiveContent(content))
    ? ""
    : `<title>${escapeHtml(title)}</title><style>${FRAGMENT_STYLES}</style>`;
  const html = page.childNodes.filter(isHtmlElement).map((element) => serializeOuter(element)).join("");
  return `<!doctype html>${siteCsp("'unsafe-inline'")}<meta charset="utf-8">${viewport}${firstScript(nonce, ATTRIBUTE_HANDLERS)}${fragmentHead}${html}`;
}

/** Browsers hide a nonce from attributes, but the property keeps it. */
export function pageNonce(): string | undefined {
  return document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce || undefined;
}

const SLIDES_EXTENSION = ".slides.html";
export const SLIDE_WIDTH = 1280;
export const SLIDE_HEIGHT = 720;
export const SLIDE_GAP = 32;

const SLIDES_CSP =
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'">`;

const SLIDES_BASE_STYLES = `
  :where(:root) {
    color-scheme: light;
    --bg: #ffffff; --fg: #1b1b1f; --muted: #5d5d68; --accent: #2f4fd8; --on-accent: #ffffff;
    --font: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  }
  :where(html, body) { margin: 0; padding: 0; background: transparent; }
  :where(*, *::before, *::after) { box-sizing: border-box; }
  :where(body > section) {
    padding: 72px 96px; display: flex; flex-direction: column; gap: 28px;
    background: var(--bg); color: var(--fg); font-family: var(--font); font-size: 30px; line-height: 1.4;
    overflow-wrap: anywhere;
  }
  :where(body > section *) { min-width: 0; }
  :where(section h1, section h2, section h3, section p, section ul, section ol, section blockquote, section figure) { margin: 0; }
  :where(section h1) { font-size: 80px; line-height: 1.05; letter-spacing: -0.02em; }
  :where(section h2) { font-size: 52px; line-height: 1.1; letter-spacing: -0.015em; }
  :where(section h3) { font-size: 34px; line-height: 1.2; }
  :where(section ul, section ol) { padding-left: 1.2em; display: flex; flex-direction: column; gap: 14px; }
  :where(section li)::marker { color: var(--accent); }
  :where(section img, section svg) { display: block; max-width: 100%; min-height: 0; object-fit: contain; }
  :where(body > section[data-layout="title"]) { justify-content: center; }
  :where([data-layout="title"] h1) { font-size: 96px; max-width: 16ch; }
  :where([data-layout="title"] p) { color: var(--muted); font-size: 34px; }
  :where(body > section[data-layout="section"]) { justify-content: flex-end; padding-bottom: 96px; background: var(--accent); color: var(--on-accent); }
  :where([data-layout="section"] h2) { font-size: 72px; }
  :where(body > section[data-layout="two-column"]) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-rows: auto minmax(0, 1fr); gap: 40px 64px; align-content: start; }
  :where([data-layout="two-column"] > h1, [data-layout="two-column"] > h2, [data-layout="two-column"] > h3, [data-layout="two-column"] > header, [data-layout="two-column"] > footer, [data-slide-wide]) { grid-column: 1 / -1; }
  :where([data-slide-columns]) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: inherit; }
  :where([data-layout="image"] img, [data-layout="image"] svg) { flex: 1 1 0; width: 100%; }
  :where(body > section[data-layout="quote"]) { justify-content: center; }
  :where([data-layout="quote"] blockquote) { font-size: 52px; line-height: 1.25; font-weight: 600; letter-spacing: -0.01em; }
  :where([data-layout="quote"] p) { color: var(--muted); }
  :where(body > section[data-layout="big-number"]) { justify-content: center; }
  :where([data-layout="big-number"] > strong) { font-size: 200px; line-height: 1; font-weight: 800; letter-spacing: -0.04em; color: var(--accent); }
`;

const SLIDES_FRAME_STYLES = `
  html, body { margin: 0 !important; padding: 0 !important; }
  body {
    display: flex !important; flex-direction: column !important; align-items: stretch !important; justify-content: flex-start !important;
    gap: ${SLIDE_GAP}px !important; width: ${SLIDE_WIDTH}px !important; height: auto !important; min-height: 0 !important;
    max-width: none !important; max-height: none !important; border: 0 !important;
  }
  body > section {
    box-sizing: border-box !important; position: relative !important; flex: none !important; margin: 0 !important;
    width: ${SLIDE_WIDTH}px !important; height: ${SLIDE_HEIGHT}px !important; overflow: hidden !important;
    min-width: ${SLIDE_WIDTH}px !important; max-width: ${SLIDE_WIDTH}px !important;
    min-height: ${SLIDE_HEIGHT}px !important; max-height: ${SLIDE_HEIGHT}px !important;
  }
  body > section aside.notes { display: none !important; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  @media screen { body > section { box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.08); } }
  @media print {
    @page { size: ${SLIDE_WIDTH}px ${SLIDE_HEIGHT}px; margin: 0; }
    body { gap: 0 !important; }
    body > section { break-after: page; break-inside: avoid; }
    body > section:last-of-type { break-after: auto; }
  }
`;

function isSlideBodyChild(child: HtmlElement): boolean {
  if (["h1", "h2", "h3", "header", "footer"].includes(child.tagName)) return false;
  const isNotes = child.tagName === "aside" && !!htmlAttribute(child, "class")?.split(/\s+/).includes("notes");
  return !isNotes;
}

function slideBodyChildren(element: HtmlElement): HtmlElement[] {
  return element.childNodes.filter(isHtmlElement).filter(isSlideBodyChild);
}

function parsedSlides(content: string): { styles: string[]; slides: HtmlElement[] } {
  const fragment = parseFragment(stripActiveContent(content));
  const styles: string[] = [];
  const takeStyles = (parent: HtmlElement) => {
    parent.childNodes = parent.childNodes.filter((child) => {
      if (!isHtmlElement(child)) return true;
      if (child.tagName === "style") styles.push(serializeOuter(child));
      if (["style", "link", "meta", "base", "script"].includes(child.tagName)) return false;
      takeStyles(child);
      return true;
    });
  };
  const slides: HtmlElement[] = [];
  for (const node of fragment.childNodes) {
    if (!isHtmlElement(node)) continue;
    if (node.tagName === "style") styles.push(serializeOuter(node));
    if (node.tagName !== "section") continue;
    takeStyles(node);

    const body = slideBodyChildren(node);
    const isTwoColumn = htmlAttribute(node, "data-layout") === "two-column" && body.length === 1;
    if (isTwoColumn) {
      const wrapper = body[0];
      wrapper.attrs = wrapper.attrs.filter(
        (attr) => attr.name !== "data-slide-wide" && attr.name !== "data-slide-columns",
      );
      wrapper.attrs.push({ name: "data-slide-wide", value: "" });

      const columns = slideBodyChildren(wrapper);
      const columnTags = ["div", "article", "section"];
      if (columns.length === 2 && columns.every((column) => columnTags.includes(column.tagName))) {
        wrapper.attrs.push({ name: "data-slide-columns", value: "" });
      }
    }
    slides.push(node);
  }
  return { styles, slides };
}

export function slideCount(content: string): number {
  return parsedSlides(content).slides.length;
}

export function slidesHeight(count: number): number {
  return Math.max(count, 1) * (SLIDE_HEIGHT + SLIDE_GAP) - SLIDE_GAP;
}

export function slidesDocument(
  content: string,
  { only, title }: { only?: number; title?: string } = {},
): string {
  const { styles, slides } = parsedSlides(content);
  let selected = slides;
  if (only !== undefined) {
    selected = Number.isInteger(only) && only >= 0 ? slides.slice(only, only + 1) : [];
  }
  let placeholders = "";
  if (only !== undefined && selected.length) {
    placeholders = slides
      .slice(0, only)
      .map((slide) =>
        serializeOuter({
          ...slide,
          childNodes: [],
          attrs: [
            ...slide.attrs.filter((attr) => attr.name !== "style"),
            { name: "data-slide-placeholder", value: "" },
            { name: "style", value: "display:none!important" },
          ],
        }),
      )
      .join("");
  }

  const body = placeholders + selected.map((slide) => serializeOuter(slide)).join("\n");
  const titleTag = title ? `<title>${escapeHtml(title)}</title>` : "";
  return `<!doctype html><html><head>${SLIDES_CSP}<meta charset="utf-8">${titleTag}<style>${SLIDES_BASE_STYLES}</style>${styles.join("")}<style>${SLIDES_FRAME_STYLES}</style></head><body>${body}</body></html>`;
}

const isWholeDocument = (html: string) => /<html[\s>]/i.test(html);

/** The artifact without its scripts, for thumbnails, printing and export. */
export function toDocument(artifact: Pick<Artifact, "title" | "type" | "content">): string {
  if (artifact.type === "slides") return slidesDocument(artifact.content, { title: artifact.title });
  const files = artifact.type === "html" ? siteFiles(artifact.content) : null;
  if (files) return composeSite(files);
  const html = bodyHtml(artifact);

  if (!isWholeDocument(html)) {
    return (
      `<!doctype html><html><head>${NO_SCRIPTS_CSP}<meta charset="utf-8">${VIEWPORT_META}<title>${escapeHtml(artifact.title)}</title><style>${FRAGMENT_STYLES}${artifact.type === "markdown" ? NOTE_STYLES : ""}</style></head><body>${html}</body></html>`
    );
  }

  const viewport = /<meta[^>]+name\s*=\s*["']?viewport/i.test(html) ? "" : VIEWPORT_META;
  const injection = `${viewport}<style>${MOBILE_GUARD_STYLES}</style>`;

  return withLeadingCsp(withHeadInjection(html, injection));
}

function withHeadInjection(html: string, injection: string): string {
  if (/<\/head\s*>/i.test(html)) {
    return html.replace(/<\/head\s*>/i, injection + "</head>");
  }
  if (/<html[^>]*>/i.test(html)) {
    return html.replace(/<html[^>]*>/i, (tag) => tag + injection);
  }
  return injection + html;
}

export function replaceArtifactBlocks(
  content: string,
  replace: (index: number) => string | undefined,
): string {
  let index = 0;
  return content.replace(ARTIFACT_BLOCK, (block) => replace(index++) ?? block);
}

/** Put CSP immediately after the doctype: it only governs content parsed after the meta tag. */
function withLeadingCsp(html: string): string {
  return `<!doctype html>${NO_SCRIPTS_CSP}${html.replace(/^\s*<!doctype[^>]*>/i, "")}`;
}

function titleSlug(title: string): string {
  return title
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .toLowerCase();
}

const ARTIFACT_EXTENSION = { markdown: "md", html: "html", slides: SLIDES_EXTENSION.slice(1) } as const;

function extensionFor(artifact: Pick<Artifact, "type">, name: string | undefined): string {
  return artifact.type === "code" ? codeLanguageOf(name).ext : ARTIFACT_EXTENSION[artifact.type];
}

const UNSAFE_PATH_CHARS = /[\\:*?"<>|]/g;

function requestedPath(artifact: Pick<Artifact, "title" | "type" | "path">): { base: string; ext: string } {
  const raw = artifact.path ?? "";
  const parts = raw
    .split("/")
    .map((p) => p.replace(UNSAFE_PATH_CHARS, "-").trim())
    .filter((p) => p && p !== "." && p !== "..");
  const last = raw.trimEnd().endsWith("/") ? undefined : parts.pop();
  const stripped = last?.replace(/\.slides\.html$/i, "").replace(/\.[^.]+$/, "");
  const name = stripped || titleSlug(artifact.title) || "untitled";

  return { base: [...parts, name].join("/"), ext: extensionFor(artifact, last) };
}

export function artifactPath(artifact: Pick<Artifact, "title" | "type" | "path">): string {
  const { base, ext } = requestedPath(artifact);
  return `${base}.${ext}`;
}

export function libraryPath(
  artifact: Pick<Artifact, "title" | "type" | "path">,
  taken: ReadonlySet<string>,
): string {
  const { base, ext } = requestedPath(artifact);
  let path = `${base}.${ext}`;
  for (let n = 2; taken.has(path); n++) path = `${base} (${n}).${ext}`;
  return path;
}

export function fileName(title: string, extension: string): string {
  return `${titleSlug(title) || "document"}.${extension}`;
}

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoke only after the click — Firefox aborts the download if the URL disappears in the same tick.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function downloadArtifactSource(artifact: Artifact): void {
  if (artifact.type !== "code") {
    const blob = new Blob([artifact.content], { type: "text/markdown;charset=utf-8" });
    downloadBlob(blob, fileName(artifact.title, "md"));
    return;
  }
  const name = artifact.path?.split("/").pop();
  const known = name && artifactTypeOf(name) === "code";
  const blob = new Blob([artifact.content], { type: "text/plain;charset=utf-8" });
  downloadBlob(blob, known ? name : fileName(artifact.title, "txt"));
}

export function downloadArtifact(artifact: Artifact): void {
  if (artifact.type === "html" || artifact.type === "slides") downloadArtifactHtml(artifact);
  else downloadArtifactSource(artifact);
}

export function downloadArtifactHtml(artifact: Pick<Artifact, "title" | "type" | "content">): void {
  downloadBlob(
    new Blob([runsScript(artifact) ? runningPage(artifact) : toDocument(artifact)], { type: "text/html;charset=utf-8" }),
    fileName(artifact.title, "html"),
  );
}

export function downloadSiteFile(name: SiteFile, text: string): void {
  downloadBlob(new Blob([text], { type: "text/plain;charset=utf-8" }), name);
}

export function downloadArtifactDoc(artifact: Artifact): void {
  const wrapped = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head>${NO_SCRIPTS_CSP}<meta charset="utf-8"><title>${escapeHtml(artifact.title)}</title></head><body>${bodyHtml(artifact)}</body></html>`;
  downloadBlob(
    new Blob([wrapped], { type: "application/msword;charset=utf-8" }),
    fileName(artifact.title, "doc"),
  );
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
