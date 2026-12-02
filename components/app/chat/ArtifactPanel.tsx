"use client";

import * as React from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Download, Ellipsis, Expand, Presentation, Printer, RotateCcw, Shrink, X } from "@/components/kit/icons";
import { Menu, type MenuItem } from "@/components/kit/Menu";
import { Segmented } from "@/components/kit/Segmented";
import { useNarrow, useNow } from "@/components/kit/useMounted";
import { codeLanguageOf, composeSite, pageNonce, siteFiles, slideCount, toDocument, withSiteFile, type ArtifactType, type SiteFile } from "@/lib/artifacts/artifacts";
import { cx } from "@/lib/ui/cx";
import { ShellContext } from "@/components/app/AppShell";
import { exactStamp } from "@/components/app/ChatsView";
import { NumberedTextArea } from "@/components/app/NumberedTextArea";
import { VersionPicker, versionMenuItems, type FileVersionItem, type FileVersionsProps } from "@/components/app/project/FileVersions";
import { printSlides, SlidePresenter, SlideViewer } from "@/components/app/chat/Slides";

const WIDTH_KEY = "karui-artifact-width";
const MIN = 380;
const DEFAULT = 720;
// Narrower than this, the header controls move into ⋯.
const COMPACT_HEADER = 600;
// Your own edits kept besides the current one; versions Karui wrote always stay.
const VERSIONS_BACK = 5;
// Docs and single-file sites never run scripts; same-origin is only there so the frame can be printed.
const SANDBOX = "allow-same-origin allow-modals allow-popups allow-popups-to-escape-sandbox";
// A site's script.js runs only in this frame. Never add allow-same-origin here: the page would get the app's origin,
// and with it the key, the chats and the DOM. Without it the page is an opaque origin with no storage of its own.
// Forms are allowed so their submit event fires; the page's CSP (form-action 'none') still stops them being sent.
const RUN_SANDBOX = "allow-scripts allow-forms";

/** A version of a chat's file that Karui wrote, numbered from 1; the last one is `source`. */
export type ArtifactVersion = { number: number; content: string; savedAt: string };

/**
 * `id` keeps each artifact's edits apart. `history` lists the versions Karui wrote in this chat, oldest first, and `openAt` the
 * one to show first.
 */
export type ArtifactPanelData = {
  id: string;
  title: string;
  type: ArtifactType;
  source: string;
  /** For code, the file's extension names its language. */
  path?: string;
  streaming?: boolean;
  history?: ArtifactVersion[];
  openAt?: number;
};

function useDesktop() {
  const [desktop, setDesktop] = React.useState(true);
  React.useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const update = () => setDesktop(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return desktop;
}

function maxWidth() {
  return Math.round(window.innerWidth * 0.7);
}

function IconButton({
  label,
  onClick,
  disabled,
  children,
  className,
}: {
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={cx(
        "grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-muted transition-[background-color,color,transform,opacity] duration-150 hover:bg-surface-2 hover:text-fg active:scale-[0.94] disabled:pointer-events-none disabled:opacity-40",
        className,
      )}
    >
      {children}
    </button>
  );
}

/** Fills the panel to its edges. A site keeps a white canvas under its own colours; a doc (`note`) takes the app's theme. */
export function DocumentPaper({ title, document, frameRef, note }: { title: string; document: string; frameRef?: React.Ref<HTMLIFrameElement>; note?: boolean }): React.JSX.Element {
  return <iframe ref={frameRef} title={title} srcDoc={document} sandbox={SANDBOX} className={cx("size-full border-0", !note && "bg-white")} />;
}

/** One slide at a time on the panel's own background; each slide carries its colours to its edge. */
export function SlideDeck({
  title,
  source,
  frameRef,
  slide,
  onSlide,
}: {
  title: string;
  source: string;
  frameRef?: React.Ref<HTMLIFrameElement>;
  slide?: number;
  onSlide?: (slide: number) => void;
}): React.JSX.Element {
  return <SlideViewer title={title} source={source} sandbox={SANDBOX} frameRef={frameRef} slide={slide} onSlide={onSlide} />;
}

export function RunningSite({ title, document }: { title: string; document: string }): React.JSX.Element {
  return <iframe title={title} srcDoc={document} sandbox={RUN_SANDBOX} referrerPolicy="no-referrer" className="size-full border-0 bg-white" />;
}

const SITE_TABS: { value: SiteFile; label: string; language: string }[] = [
  { value: "index.html", label: "HTML", language: "markup" },
  { value: "style.css", label: "CSS", language: "css" },
  { value: "script.js", label: "JS", language: "javascript" },
];

function WritingSkeleton({ label }: { label: string }) {
  return (
    <div className="flex h-full flex-col gap-3 px-8 py-10" aria-label={label}>
      <span className="h-4 w-1/2 animate-pulse rounded-full bg-surface-2" />
      <span className="mt-3 h-2.5 w-full animate-pulse rounded-full bg-surface-2" />
      <span className="h-2.5 w-11/12 animate-pulse rounded-full bg-surface-2" />
      <span className="h-2.5 w-4/5 animate-pulse rounded-full bg-surface-2" />
      <span className="mt-4 h-2.5 w-full animate-pulse rounded-full bg-surface-2" />
      <span className="h-2.5 w-2/3 animate-pulse rounded-full bg-surface-2" />
    </div>
  );
}

/** Downloads get what's on screen, edits included. */
type Downloads = {
  onDownloadHtml: (source: string) => void;
  onDownloadDoc: (source: string) => void;
  /** The file as written: Markdown for a note, the source file for code. */
  onDownloadSource?: (source: string) => void;
  /** One file of a site with a script. */
  onDownloadFile?: (name: SiteFile, text: string) => void;
  onDownloadPptx?: (source: string) => void;
  onExportGoogleDocs?: (source: string) => void;
  exportingGoogleDocs?: boolean;
};

type Version = ArtifactVersion & { fromKarui?: boolean };

/** Edits are never saved: they live in the panel while the chat is open, and versions are only for going back. */
type Edits = { versions: Version[]; draft: string };
type SlideSession = { key: string; slide: number; source: string | null };
type PresentationControls = { slide: number; onSlide: (slide: number) => void; onPresent: (source: string) => void };

function startEdits(artifact: ArtifactPanelData): Edits {
  const history = artifact.history ?? [{ number: 1, content: artifact.source, savedAt: new Date().toISOString() }];
  return { versions: history.map((v) => ({ ...v, fromKarui: true })), draft: artifact.source };
}

function withVersion(edits: Edits, content: string): Edits {
  const current = edits.versions[edits.versions.length - 1];
  if (content === current.content) return { ...edits, draft: content };
  const next = { number: current.number + 1, content, savedAt: new Date().toISOString() };
  const yours = edits.versions.filter((v) => !v.fromKarui);
  return { versions: [...edits.versions.filter((v) => v.fromKarui), ...yours.slice(-VERSIONS_BACK), next], draft: content };
}

/** How the panel names what it holds, and the format shown in its subtitle and editor. */
function kindOf(artifact: ArtifactPanelData): { writing: string; format: string; language?: string } {
  if (artifact.type === "markdown") return { writing: "Writing doc…", format: "Markdown" };
  if (artifact.type === "code") {
    const { label, prism } = codeLanguageOf(artifact.path);
    return { writing: "Writing code…", format: label, language: prism };
  }
  if (artifact.type === "slides") return { writing: "Writing slides…", format: "Slides" };
  return { writing: "Writing site…", format: "HTML" };
}

function slidesLabel(count: number): string {
  return count === 1 ? "1 slide" : `${count} slides`;
}

function asItem(v: Version): FileVersionItem {
  return { id: String(v.number), number: v.number, savedAt: v.savedAt, size: new Blob([v.content]).size, kept: false };
}

function PanelBody({
  artifact,
  edits: saved,
  onEdits,
  presentation,
  onClose,
  expanded,
  onToggleExpand,
  onDownloadHtml,
  onDownloadDoc,
  onDownloadSource,
  onDownloadFile,
  onDownloadPptx,
  onExportGoogleDocs,
  exportingGoogleDocs,
  mobile,
}: Downloads & {
  artifact: ArtifactPanelData;
  edits?: Edits;
  onEdits: (edits: Edits) => void;
  presentation: PresentationControls;
  onClose: () => void;
  expanded?: boolean;
  onToggleExpand?: () => void;
  mobile?: boolean;
}) {
  const [tab, setTab] = React.useState<"preview" | "edit" | SiteFile>("preview");
  // Restart reloads the running site from its first line.
  const [run, setRun] = React.useState(0);
  const { slide, onSlide: setSlide } = presentation;
  // A card on the latest version opens the current one, so your edits in the panel stay in view as new versions.
  const [viewing, setViewing] = React.useState<number | null>(
    artifact.openAt !== undefined && artifact.openAt !== artifact.history?.at(-1)?.number ? artifact.openAt : null,
  );
  const frameRef = React.useRef<HTMLIFrameElement>(null);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const compact = useNarrow(rootRef, COMPACT_HEADER);
  const { sidebarHidden } = React.useContext(ShellContext);
  const now = useNow();

  const ready = !artifact.streaming;
  const note = artifact.type === "markdown";
  const code = artifact.type === "code";
  const slides = artifact.type === "slides";
  const { writing, format, language } = kindOf(artifact);
  const edits = saved ?? startEdits(artifact);
  const current = edits.versions[edits.versions.length - 1];
  const shownVersion = viewing === null || viewing === current.number ? null : (edits.versions.find((v) => v.number === viewing) ?? null);
  const content = shownVersion ? shownVersion.content : edits.draft;
  const files = React.useMemo(() => (artifact.type === "html" ? siteFiles(content) : null), [artifact.type, content]);
  const fileTab = files && SITE_TABS.find((t) => t.value === tab);
  const count = slides ? slideCount(content) : 0;
  // Code has no paper: it opens straight in the editor, an earlier version read only.
  const showsPaper = ready && !code && (tab === "preview" || (!!shownVersion && !fileTab));
  const document = React.useMemo(() => {
    if (!showsPaper || slides) return "";
    return files ? composeSite(files, { nonce: pageNonce() }) : toDocument({ title: artifact.title, type: artifact.type, content });
  }, [showsPaper, slides, files, artifact.title, artifact.type, content]);
  const views = files
    ? [{ value: "preview" as const, label: "Preview" }, ...SITE_TABS]
    : [
        { value: "preview" as const, label: "Preview" },
        { value: "edit" as const, label: "Edit" },
      ];

  const commit = () => edits.draft !== current.content && onEdits(withVersion(edits, edits.draft));
  const showTab = (next: "preview" | "edit" | SiteFile) => {
    if (next === "preview") commit();
    setTab(next);
  };

  const versions: FileVersionsProps = {
    list: [...edits.versions.slice(0, -1)].reverse().map(asItem),
    error: false,
    viewing: shownVersion && { version: asItem(shownVersion), content: shownVersion.content, error: false },
    restoring: false,
    // Unsaved typing becomes the newest version, so it's in the list.
    onLoad: commit,
    onView: (v) => {
      commit();
      setViewing(v && v.number !== current.number ? v.number : null);
      setTab("preview");
    },
    onRestore: (v) => {
      const restored = edits.versions.find((x) => x.number === v.number);
      if (restored) onEdits(withVersion(edits, restored.content));
      setViewing(null);
    },
    onDelete: () => {},
    onKeep: () => {},
  };
  const currentVersion = { number: current.number, kept: false };

  // Code is only ever its own file: a web page or Word copy of a program helps no one. Neither is a site that runs.
  const downloads: MenuItem[] = slides ? [
    ...(onDownloadPptx ? [{ label: "PowerPoint", hint: ".pptx", onSelect: () => onDownloadPptx(content) }] : []),
    { label: "PDF", hint: ".pdf", onSelect: () => printSlides(artifact.title, content) },
    { label: "Web page", hint: ".html", onSelect: () => onDownloadHtml(content) },
  ] : files ? [
    { label: "Web page", hint: ".html", onSelect: () => onDownloadHtml(content) },
    ...(onDownloadFile ? SITE_TABS.map((t) => ({ label: t.value, onSelect: () => onDownloadFile(t.value, files[t.value]) })) : []),
  ] : code ? [
    ...(onDownloadSource ? [{ label: `${format} file`, hint: `.${codeLanguageOf(artifact.path).ext}`, onSelect: () => onDownloadSource(content) }] : []),
  ] : [
    ...(note && onDownloadSource ? [{ label: "Markdown", hint: ".md", onSelect: () => onDownloadSource(content) }] : []),
    { label: "Web page", hint: ".html", onSelect: () => onDownloadHtml(content) },
    { label: "Word document", hint: ".doc", onSelect: () => onDownloadDoc(content) },
    ...(onExportGoogleDocs ? exportingGoogleDocs
      ? [{ type: "header" as const, content: <p role="status" className="text-[13px] text-muted">Exporting to Google Docs…</p> }]
      : [{ label: "Export to Google Docs", onSelect: () => onExportGoogleDocs(content) }] : []),
  ];
  const print = () => frameRef.current?.contentWindow?.print();
  const restart = () => setRun((n) => n + 1);
  const present = () => {
    commit();
    presentation.onPresent(content);
  };
  const menuItems: MenuItem[] = [
    ...(!shownVersion && !code
      ? [
          { type: "header" as const, content: <p className="text-label text-muted">View</p> },
          ...views.map((v) => ({ label: v.label, checked: tab === v.value, onSelect: () => showTab(v.value) })),
          { type: "separator" as const },
        ]
      : []),
    ...versionMenuItems(currentVersion, false, versions, now),
    { type: "separator" },
    ...(slides && count > 0 ? [{ label: "Present", icon: <Presentation className="size-3.5" />, onSelect: present }] : []),
    ...(showsPaper
      ? [
          files
            ? { label: "Restart", icon: <RotateCcw className="size-3.5" />, onSelect: restart }
            : { label: "Print or save as PDF", icon: <Printer className="size-3.5" />, onSelect: print },
          { type: "separator" as const },
        ]
      : []),
    { type: "header", content: <p className="text-label text-muted">Download</p> },
    ...downloads,
  ];

  const subtitle = artifact.streaming
    ? writing
    : shownVersion
      ? [`v${shownVersion.number}`, now && exactStamp(shownVersion.savedAt, now), "read only"].filter(Boolean).join(" · ")
      : [current.number > 1 || compact ? `v${current.number}` : null, artifact.type === "html" ? (files ? "HTML · CSS · JS" : "HTML") : slides ? `${format} · ${slidesLabel(count)}` : format].filter(Boolean).join(" · ");

  // An earlier version can't be edited, so Restore takes the place of Preview / Edit.
  const restore = shownVersion && (
    <button
      type="button"
      onClick={() => versions.onRestore(asItem(shownVersion))}
      title={`Makes v${shownVersion.number} the newest version, v${current.number + 1}`}
      className="mx-1 flex h-7 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full bg-inverse px-3 text-[12.5px] font-medium text-on-inverse transition-[opacity,transform] duration-150 hover:opacity-85 active:scale-[0.97]"
    >
      <RotateCcw className="size-3" />
      Restore
    </button>
  );

  return (
    <div
      ref={rootRef}
      className="flex h-full min-w-0 flex-col bg-surface"
      onKeyDown={(e) => {
        // Escape returns to the current version before it closes the panel.
        if (e.key === "Escape" && shownVersion) {
          e.preventDefault();
          setViewing(null);
        }
      }}
    >
      <div className={cx("flex h-14 shrink-0 items-center gap-1 border-b border-line pl-5 pr-2", expanded && sidebarHidden && "md:pl-14")}>
        <div className="mr-2 min-w-0 flex-1">
          <p className="truncate text-[14px] font-medium tracking-[-0.01em]">{artifact.title}</p>
          <p className={cx("truncate font-mono text-[11px] text-muted", artifact.streaming && "text-shimmer")}>{subtitle}</p>
        </div>
        {ready && !compact && (
          <>
            <VersionPicker current={currentVersion} canKeep={false} p={versions} />
            {restore ?? (!code && (
              <Segmented
                id={mobile ? "artifact-view-mobile" : "artifact-view"}
                label="View"
                size="sm"
                className="mx-1 shrink-0"
                options={views}
                value={tab}
                onChange={showTab}
              />
            ))}
          </>
        )}
        {onToggleExpand && (
          <IconButton label={expanded ? "Show the chat again" : "Expand over the chat"} onClick={onToggleExpand}>
            {expanded ? <Shrink className="size-[16px]" /> : <Expand className="size-[16px]" />}
          </IconButton>
        )}
        {ready && !compact && slides && (
          <IconButton label="Present" onClick={present} disabled={count === 0}>
            <Presentation className="size-[17px]" />
          </IconButton>
        )}
        {ready && !compact && (
          <>
            {/* Disabled rather than hidden while editing, so the header doesn't shift. Code is never printed, and a
                running site can't be: its frame has an origin of its own. */}
            {files ? (
              <IconButton label={showsPaper ? "Restart" : "Switch to Preview to restart"} onClick={restart} disabled={!showsPaper}>
                <RotateCcw className="size-[16px]" />
              </IconButton>
            ) : !code && (
              <IconButton label={showsPaper ? "Print or save as PDF" : "Switch to Preview to print"} onClick={print} disabled={!showsPaper}>
                <Printer className="size-[17px]" />
              </IconButton>
            )}
            <Menu label="Download" placement="bottom-end" items={downloads}>
              {({ open, triggerProps }) => (
                <button
                  {...triggerProps}
                  aria-label="Download"
                  title="Download"
                  className={cx(
                    "grid size-9 cursor-pointer place-items-center rounded-full transition-[background-color,color] duration-150 hover:bg-surface-2 hover:text-fg",
                    open ? "bg-surface-2 text-fg" : "text-muted",
                  )}
                >
                  <Download className="size-[17px]" />
                </button>
              )}
            </Menu>
          </>
        )}
        {ready && compact && (
          <Menu label={`Actions for ${artifact.title}`} sheetTitle={artifact.title} items={menuItems} onOpenChange={(open) => open && commit()}>
            {({ open, triggerProps }) => (
              <button
                {...triggerProps}
                aria-label={`Actions for ${artifact.title}`}
                className={cx(
                  "grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-muted transition-colors duration-150 hover:bg-surface-2 hover:text-fg",
                  open && "bg-surface-2 text-fg",
                )}
              >
                <Ellipsis />
              </button>
            )}
          </Menu>
        )}
        {compact && restore}
        <IconButton label="Close" onClick={onClose}>
          <X className="size-[18px]" />
        </IconButton>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col">
        {!ready ? (
          <div className="absolute inset-0">
            <WritingSkeleton label={writing} />
          </div>
        ) : showsPaper ? (
          // An earlier version sits in the same frame as the current one, so switching doesn't move the page.
          <div className="absolute inset-0">
            {files ? (
              <RunningSite key={run} title={shownVersion ? `${artifact.title}, v${shownVersion.number}` : artifact.title} document={document} />
            ) : slides ? (
              <SlideDeck
                title={shownVersion ? `${artifact.title}, v${shownVersion.number}` : artifact.title}
                source={content}
                frameRef={frameRef}
                slide={slide}
                onSlide={setSlide}
              />
            ) : (
              <DocumentPaper title={shownVersion ? `${artifact.title}, v${shownVersion.number}` : artifact.title} document={document} frameRef={frameRef} note={note} />
            )}
          </div>
        ) : fileTab ? (
          <NumberedTextArea
            key={`${fileTab.value}:${shownVersion?.number ?? "draft"}`}
            label={`${fileTab.value} of ${artifact.title}${shownVersion ? `, v${shownVersion.number}` : ""}`}
            value={files[fileTab.value]}
            spellCheck={false}
            readOnly={!!shownVersion}
            language={fileTab.language}
            onChange={(text) => onEdits({ ...edits, draft: withSiteFile(edits.draft, fileTab.value, text) })}
          />
        ) : (
          <NumberedTextArea
            key={shownVersion?.number ?? "draft"}
            label={`${format} of ${artifact.title}${shownVersion ? `, v${shownVersion.number}` : ""}`}
            value={content}
            spellCheck={note}
            readOnly={!!shownVersion}
            language={language}
            onChange={(draft) => onEdits({ ...edits, draft })}
          />
        )}
      </div>
    </div>
  );
}

export function ArtifactPanel({
  artifact,
  onClose,
  onDownloadHtml,
  onDownloadDoc,
  onDownloadSource,
  onDownloadFile,
  onDownloadPptx,
  onExportGoogleDocs,
  exportingGoogleDocs,
}: Downloads & {
  artifact: ArtifactPanelData | null;
  onClose: () => void;
}): React.JSX.Element {
  const reduce = useReducedMotion();
  const [width, setWidth] = React.useState(DEFAULT);
  const [dragging, setDragging] = React.useState(false);
  const [expanded, setExpanded] = React.useState(false);
  // Held here, not in the body, so closing the panel keeps them.
  const [edits, setEdits] = React.useState<Record<string, Edits>>({});
  // The desktop panel and phone sheet remount on rotation; the presentation must not.
  const [slideSession, setSlideSession] = React.useState<SlideSession | null>(null);
  const viewKey = artifact ? `${artifact.id}:${artifact.openAt ?? "latest"}` : "";
  const activeSession = slideSession?.key === viewKey ? slideSession : null;
  const changeSlide = React.useCallback((slide: number) => {
    if (!viewKey) return;
    setSlideSession((current) => ({ key: viewKey, slide, source: current?.key === viewKey ? current.source : null }));
  }, [viewKey]);
  const stopPresenting = React.useCallback(() => setSlideSession((current) => current && { ...current, source: null }), []);
  const desktop = useDesktop();

  React.useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(WIDTH_KEY));
      if (saved) setWidth(Math.min(Math.max(saved, MIN), maxWidth()));
    } catch {}
  }, []);

  React.useEffect(() => {
    if (!artifact) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [artifact, onClose]);

  const open = !!artifact;
  React.useEffect(() => {
    if (!open) {
      setExpanded(false);
      setSlideSession(null);
    }
  }, [open]);

  const commit = (w: number) => {
    const clamped = Math.min(Math.max(w, MIN), maxWidth());
    setWidth(clamped);
    try {
      localStorage.setItem(WIDTH_KEY, String(clamped));
    } catch {}
  };

  const startDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    // Without this the drag also selects chat text, and the browser cancels the pointer to drag that selection.
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    setDragging(true);
    let next = startW;
    const move = (m: PointerEvent) => {
      next = Math.min(Math.max(startW + (startX - m.clientX), MIN), maxWidth());
      setWidth(next);
    };
    // Fires after pointerup and pointercancel alike; a cancelled drag sends no pointerup and would leave the page unclickable.
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("lostpointercapture", end);
      setDragging(false);
      commit(next);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", end);
  };

  const common = artifact && {
    artifact,
    edits: edits[artifact.id],
    onEdits: (next: Edits) => setEdits((all) => ({ ...all, [artifact.id]: next })),
    presentation: {
      slide: activeSession?.slide ?? 0,
      onSlide: changeSlide,
      onPresent: (source: string) => setSlideSession({ key: viewKey, slide: activeSession?.slide ?? 0, source }),
    },
    onClose,
    onDownloadHtml,
    onDownloadDoc,
    onDownloadSource,
    onDownloadFile,
    onDownloadPptx,
    onExportGoogleDocs,
    exportingGoogleDocs,
  };

  return (
    <>
      <AnimatePresence initial={false}>
        {common && desktop && (
          <motion.aside
            key="artifact"
            aria-label="Artifact"
            initial={{ width: 0 }}
            // 100% rather than a measured width, so it follows the sliding sidebar in the same frame.
            animate={{ width: expanded ? "100%" : width }}
            exit={{ width: 0 }}
            transition={reduce || dragging ? { duration: 0 } : { type: "spring", bounce: 0, duration: 0.45 }}
            className={cx("relative h-full shrink-0 overflow-hidden", !expanded && "border-l border-line")}
          >
            {!expanded && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize document panel"
                aria-valuenow={width}
                aria-valuemin={MIN}
                tabIndex={0}
                title="Drag to resize · double-click to reset"
                onPointerDown={startDrag}
                onDoubleClick={() => commit(DEFAULT)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowLeft") commit(width + 32);
                  if (e.key === "ArrowRight") commit(width - 32);
                }}
                className="group absolute inset-y-0 left-0 z-10 w-2 -translate-x-1 cursor-col-resize touch-none"
              >
                <span
                  className={cx(
                    "absolute inset-y-0 left-1 w-px transition-[background-color,width] duration-150",
                    dragging ? "w-0.5 bg-fg/40" : "group-hover:w-0.5 group-hover:bg-fg/25 group-focus-visible:bg-fg/40",
                  )}
                />
              </div>
            )}
            <div className={cx("h-full", dragging && "pointer-events-none select-none")} style={{ width: expanded ? "100%" : width }}>
              <PanelBody key={`${common.artifact.id}:${common.artifact.openAt}`} {...common} expanded={expanded} onToggleExpand={() => setExpanded((x) => !x)} />
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {common && !desktop && (
          <motion.div
            key="artifact-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={common.artifact.title}
            initial={reduce ? { opacity: 0 } : { y: "100%" }}
            animate={reduce ? { opacity: 1 } : { y: 0 }}
            exit={reduce ? { opacity: 0 } : { y: "100%", transition: { type: "spring", bounce: 0, duration: 0.3 } }}
            transition={{ type: "spring", bounce: 0, duration: 0.45 }}
            className="fixed inset-0 z-50 overflow-hidden pt-[env(safe-area-inset-top)]"
          >
            <PanelBody key={`${common.artifact.id}:${common.artifact.openAt}`} {...common} mobile />
          </motion.div>
        )}
      </AnimatePresence>
      {artifact?.type === "slides" && activeSession?.source != null && (
        <SlidePresenter
          title={artifact.title}
          source={activeSession.source}
          slide={Math.min(activeSession.slide, Math.max(slideCount(activeSession.source) - 1, 0))}
          onSlide={changeSlide}
          onClose={stopPresenting}
        />
      )}
    </>
  );
}
