"use client";

import * as React from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  Download,
  Ellipsis,
  Expand,
  Presentation,
  Printer,
  RotateCcw,
  Shrink,
  X,
} from "@/components/kit/icons";
import { Menu, type MenuItem } from "@/components/kit/Menu";
import { Segmented } from "@/components/kit/Segmented";
import { useNarrow, useNow } from "@/components/kit/useMounted";
import {
  type ArtifactType,
  codeLanguageOf,
  composeSite,
  pageNonce,
  type SiteFile,
  siteFiles,
  slideCount,
  toDocument,
  withSiteFile,
} from "@/lib/artifacts/artifacts";
import { cx } from "@/lib/ui/cx";
import { ShellContext } from "@/components/app/AppShell";
import { exactStamp } from "@/components/app/ChatsView";
import { NumberedTextArea } from "@/components/app/NumberedTextArea";
import {
  type FileVersionItem,
  type FileVersionsProps,
  versionMenuItems,
  VersionPicker,
} from "@/components/app/project/FileVersions";
import { printSlides, SlidePresenter, SlideViewer } from "@/components/app/chat/Slides";

const WIDTH_KEY = "karui-artifact-width";
const MIN = 380;
const DEFAULT = 720;
const COMPACT_HEADER = 600;
const VERSIONS_BACK = 5;
// Docs and single-file sites never run scripts; same-origin is only there so the frame can be printed.
const SANDBOX = "allow-same-origin allow-modals allow-popups allow-popups-to-escape-sandbox";
// Never add allow-same-origin here: the page would get the app's origin, key, chats and DOM; without it the
// frame is an opaque origin. Forms stay allowed so submit events fire, and the page's CSP still stops them
// being sent.
const RUN_SANDBOX = "allow-scripts allow-forms";

export type ArtifactVersion = { number: number; content: string; savedAt: string };

export type ArtifactPanelData = {
  id: string;
  title: string;
  type: ArtifactType;
  source: string;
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

export function DocumentPaper({
  title,
  document,
  frameRef,
  note,
}: {
  title: string;
  document: string;
  frameRef?: React.Ref<HTMLIFrameElement>;
  note?: boolean;
}): React.JSX.Element {
  return (
    <iframe
      ref={frameRef}
      title={title}
      srcDoc={document}
      sandbox={SANDBOX}
      className={cx("size-full border-0", !note && "bg-white")}
    />
  );
}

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
  return (
    <SlideViewer
      title={title}
      source={source}
      sandbox={SANDBOX}
      frameRef={frameRef}
      slide={slide}
      onSlide={onSlide}
    />
  );
}

export function RunningSite({ title, document }: { title: string; document: string }): React.JSX.Element {
  return (
    <iframe
      title={title}
      srcDoc={document}
      sandbox={RUN_SANDBOX}
      referrerPolicy="no-referrer"
      className="size-full border-0 bg-white"
    />
  );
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

type Downloads = {
  onDownloadHtml: (source: string) => void;
  onDownloadDoc: (source: string) => void;
  onDownloadSource?: (source: string) => void;
  onDownloadFile?: (name: SiteFile, text: string) => void;
  onDownloadPptx?: (source: string) => void;
  onExportGoogleDocs?: (source: string) => void;
  exportingGoogleDocs?: boolean;
};

type Version = ArtifactVersion & { fromKarui?: boolean };

type Edits = { versions: Version[]; draft: string };
type SlideSession = { key: string; slide: number; source: string | null };
type PresentationControls = {
  slide: number;
  onSlide: (slide: number) => void;
  onPresent: (source: string) => void;
};

function startEdits(artifact: ArtifactPanelData): Edits {
  const history = artifact.history ?? [
    { number: 1, content: artifact.source, savedAt: new Date().toISOString() },
  ];
  return { versions: history.map((version) => ({ ...version, fromKarui: true })), draft: artifact.source };
}

function withVersion(edits: Edits, content: string): Edits {
  const current = edits.versions[edits.versions.length - 1];
  if (content === current.content) return { ...edits, draft: content };
  const next = { number: current.number + 1, content, savedAt: new Date().toISOString() };
  const yours = edits.versions.filter((version) => !version.fromKarui);
  return {
    versions: [...edits.versions.filter((version) => version.fromKarui), ...yours.slice(-VERSIONS_BACK), next],
    draft: content,
  };
}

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

function asItem(version: Version): FileVersionItem {
  return {
    id: String(version.number),
    number: version.number,
    savedAt: version.savedAt,
    size: new Blob([version.content]).size,
    kept: false,
  };
}

function downloadItems(
  artifact: ArtifactPanelData,
  content: string,
  format: string,
  files: Record<SiteFile, string> | null,
  downloads: Downloads,
): MenuItem[] {
  const {
    onDownloadHtml,
    onDownloadDoc,
    onDownloadSource,
    onDownloadFile,
    onDownloadPptx,
    onExportGoogleDocs,
    exportingGoogleDocs,
  } = downloads;
  const items: MenuItem[] = [];
  if (artifact.type === "slides") {
    if (onDownloadPptx) {
      items.push({ label: "PowerPoint", hint: ".pptx", onSelect: () => onDownloadPptx(content) });
    }
    items.push(
      { label: "PDF", hint: ".pdf", onSelect: () => printSlides(artifact.title, content) },
      { label: "Web page", hint: ".html", onSelect: () => onDownloadHtml(content) },
    );
    return items;
  }
  if (files) {
    items.push({ label: "Web page", hint: ".html", onSelect: () => onDownloadHtml(content) });
    if (onDownloadFile) {
      items.push(...SITE_TABS.map((siteFile) => ({
        label: siteFile.value,
        onSelect: () => onDownloadFile(siteFile.value, files[siteFile.value]),
      })));
    }
    return items;
  }
  if (artifact.type === "code") {
    if (onDownloadSource) {
      items.push({
        label: `${format} file`,
        hint: `.${codeLanguageOf(artifact.path).ext}`,
        onSelect: () => onDownloadSource(content),
      });
    }
    return items;
  }
  if (artifact.type === "markdown" && onDownloadSource) {
    items.push({ label: "Markdown", hint: ".md", onSelect: () => onDownloadSource(content) });
  }
  items.push(
    { label: "Web page", hint: ".html", onSelect: () => onDownloadHtml(content) },
    { label: "Word document", hint: ".doc", onSelect: () => onDownloadDoc(content) },
  );
  if (onExportGoogleDocs) {
    if (exportingGoogleDocs) {
      items.push({
        type: "header",
        content: <p role="status" className="text-[13px] text-muted">Exporting to Google Docs…</p>,
      });
    } else {
      items.push({ label: "Export to Google Docs", onSelect: () => onExportGoogleDocs(content) });
    }
  }
  return items;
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
  const [run, setRun] = React.useState(0);
  const { slide, onSlide: setSlide } = presentation;
  const [viewing, setViewing] = React.useState<number | null>(
    artifact.openAt !== undefined && artifact.openAt !== artifact.history?.at(-1)?.number
      ? artifact.openAt
      : null,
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
  const shownVersion = viewing === null || viewing === current.number
    ? null
    : (edits.versions.find((version) => version.number === viewing) ?? null);
  const content = shownVersion ? shownVersion.content : edits.draft;
  const versionSuffix = shownVersion ? `, v${shownVersion.number}` : "";
  const frameTitle = `${artifact.title}${versionSuffix}`;
  const files = React.useMemo(
    () => (artifact.type === "html" ? siteFiles(content) : null),
    [artifact.type, content],
  );
  const fileTab = files && SITE_TABS.find((siteTab) => siteTab.value === tab);
  const count = slides ? slideCount(content) : 0;
  const previewingVersion = !!shownVersion && !fileTab;
  const showsPaper = ready && !code && (tab === "preview" || previewingVersion);
  const document = React.useMemo(() => {
    if (!showsPaper || slides) return "";
    return files
      ? composeSite(files, { nonce: pageNonce() })
      : toDocument({ title: artifact.title, type: artifact.type, content });
  }, [showsPaper, slides, files, artifact.title, artifact.type, content]);
  const views = files
    ? [{ value: "preview" as const, label: "Preview" }, ...SITE_TABS]
    : [
      { value: "preview" as const, label: "Preview" },
      { value: "edit" as const, label: "Edit" },
    ];

  const commit = () => {
    if (edits.draft !== current.content) onEdits(withVersion(edits, edits.draft));
  };
  const showTab = (next: "preview" | "edit" | SiteFile) => {
    if (next === "preview") commit();
    setTab(next);
  };

  const versions: FileVersionsProps = {
    list: [...edits.versions.slice(0, -1)].reverse().map(asItem),
    error: false,
    viewing: shownVersion && { version: asItem(shownVersion), content: shownVersion.content, error: false },
    restoring: false,
    onLoad: commit,
    onView: (version) => {
      commit();
      setViewing(version && version.number !== current.number ? version.number : null);
      setTab("preview");
    },
    onRestore: (version) => {
      const restored = edits.versions.find((item) => item.number === version.number);
      if (restored) onEdits(withVersion(edits, restored.content));
      setViewing(null);
    },
    onDelete: () => {},
    onKeep: () => {},
  };
  const currentVersion = { number: current.number, kept: false };

  const downloads = downloadItems(artifact, content, format, files, {
    onDownloadHtml,
    onDownloadDoc,
    onDownloadSource,
    onDownloadFile,
    onDownloadPptx,
    onExportGoogleDocs,
    exportingGoogleDocs,
  });
  const print = () => frameRef.current?.contentWindow?.print();
  const restart = () => setRun((previous) => previous + 1);
  const present = () => {
    commit();
    presentation.onPresent(content);
  };
  const menuItems: MenuItem[] = [];
  if (!shownVersion && !code) {
    menuItems.push(
      { type: "header", content: <p className="text-label text-muted">View</p> },
      ...views.map((view) => ({
        label: view.label,
        checked: tab === view.value,
        onSelect: () => showTab(view.value),
      })),
      { type: "separator" },
    );
  }
  menuItems.push(...versionMenuItems(currentVersion, false, versions, now), { type: "separator" });
  if (slides && count > 0) {
    menuItems.push({ label: "Present", icon: <Presentation className="size-3.5" />, onSelect: present });
  }
  if (showsPaper) {
    menuItems.push(
      files
        ? { label: "Restart", icon: <RotateCcw className="size-3.5" />, onSelect: restart }
        : { label: "Print or save as PDF", icon: <Printer className="size-3.5" />, onSelect: print },
      { type: "separator" },
    );
  }
  menuItems.push(
    { type: "header", content: <p className="text-label text-muted">Download</p> },
    ...downloads,
  );

  let subtitle: string;
  if (artifact.streaming) subtitle = writing;
  else if (shownVersion) {
    subtitle = [`v${shownVersion.number}`, now && exactStamp(shownVersion.savedAt, now), "read only"]
      .filter(Boolean)
      .join(" · ");
  } else {
    const parts: string[] = [];
    if (current.number > 1 || compact) parts.push(`v${current.number}`);
    if (artifact.type === "html") parts.push(files ? "HTML · CSS · JS" : "HTML");
    else if (slides) parts.push(`${format} · ${slidesLabel(count)}`);
    else parts.push(format);
    subtitle = parts.join(" · ");
  }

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

  let stage: React.ReactNode;
  if (!ready) {
    stage = (
      <div className="absolute inset-0">
        <WritingSkeleton label={writing} />
      </div>
    );
  } else if (showsPaper) {
    let paper: React.ReactNode;
    if (files) {
      paper = <RunningSite key={run} title={frameTitle} document={document} />;
    } else if (slides) {
      paper = (
        <SlideDeck
          title={frameTitle}
          source={content}
          frameRef={frameRef}
          slide={slide}
          onSlide={setSlide}
        />
      );
    } else {
      paper = <DocumentPaper title={frameTitle} document={document} frameRef={frameRef} note={note} />;
    }
    stage = <div className="absolute inset-0">{paper}</div>;
  } else if (fileTab) {
    stage = (
      <NumberedTextArea
        key={`${fileTab.value}:${shownVersion?.number ?? "draft"}`}
        label={`${fileTab.value} of ${artifact.title}${versionSuffix}`}
        value={files[fileTab.value]}
        spellCheck={false}
        readOnly={!!shownVersion}
        language={fileTab.language}
        onChange={(text) =>
          onEdits({ ...edits, draft: withSiteFile(edits.draft, fileTab.value, text) })
        }
      />
    );
  } else {
    stage = (
      <NumberedTextArea
        key={shownVersion?.number ?? "draft"}
        label={`${format} of ${artifact.title}${versionSuffix}`}
        value={content}
        spellCheck={note}
        readOnly={!!shownVersion}
        language={language}
        onChange={(draft) => onEdits({ ...edits, draft })}
      />
    );
  }

  return (
    <div
      ref={rootRef}
      className="flex h-full min-w-0 flex-col bg-surface"
      onKeyDown={(event) => {
        if (event.key === "Escape" && shownVersion) {
          event.preventDefault();
          setViewing(null);
        }
      }}
    >
      <div
        className={cx(
          "flex h-14 shrink-0 items-center gap-1 border-b border-line pl-5 pr-2",
          expanded && sidebarHidden && "md:pl-14",
        )}
      >
        <div className="mr-2 min-w-0 flex-1">
          <p className="truncate text-[14px] font-medium tracking-[-0.01em]">{artifact.title}</p>
          <p
            className={cx("truncate font-mono text-[11px] text-muted", artifact.streaming && "text-shimmer")}
          >
            {subtitle}
          </p>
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
          <IconButton
            label={expanded ? "Show the chat again" : "Expand over the chat"}
            onClick={onToggleExpand}
          >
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
            {files ? (
              <IconButton
                label={showsPaper ? "Restart" : "Switch to Preview to restart"}
                onClick={restart}
                disabled={!showsPaper}
              >
                <RotateCcw className="size-[16px]" />
              </IconButton>
            ) : (
              !code && (
                <IconButton
                  label={showsPaper ? "Print or save as PDF" : "Switch to Preview to print"}
                  onClick={print}
                  disabled={!showsPaper}
                >
                  <Printer className="size-[17px]" />
                </IconButton>
              )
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
          <Menu
            label={`Actions for ${artifact.title}`}
            sheetTitle={artifact.title}
            items={menuItems}
            onOpenChange={(open) => open && commit()}
          >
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

      <div className="relative flex min-h-0 flex-1 flex-col">{stage}</div>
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
  const [edits, setEdits] = React.useState<Record<string, Edits>>({});
  const [slideSession, setSlideSession] = React.useState<SlideSession | null>(null);
  const viewKey = artifact ? `${artifact.id}:${artifact.openAt ?? "latest"}` : "";
  const activeSession = slideSession?.key === viewKey ? slideSession : null;
  const changeSlide = React.useCallback((slide: number) => {
    if (!viewKey) return;
    setSlideSession((current) => ({
      key: viewKey,
      slide,
      source: current?.key === viewKey ? current.source : null,
    }));
  }, [viewKey]);
  const stopPresenting = React.useCallback(
    () => setSlideSession((current) => current && { ...current, source: null }),
    [],
  );
  const desktop = useDesktop();

  React.useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(WIDTH_KEY));
      if (saved) setWidth(Math.min(Math.max(saved, MIN), maxWidth()));
    } catch {}
  }, []);

  React.useEffect(() => {
    if (!artifact) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) onClose();
    };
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

  const commit = (nextWidth: number) => {
    const clamped = Math.min(Math.max(nextWidth, MIN), maxWidth());
    setWidth(clamped);
    try {
      localStorage.setItem(WIDTH_KEY, String(clamped));
    } catch {}
  };

  const startDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    // Without this the drag also selects chat text, and the browser cancels the pointer to drag that
    // selection.
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    setDragging(true);
    let nextWidth = startWidth;
    const move = (moveEvent: PointerEvent) => {
      nextWidth = Math.min(Math.max(startWidth + (startX - moveEvent.clientX), MIN), maxWidth());
      setWidth(nextWidth);
    };
    // Fires after pointerup and pointercancel alike; a cancelled drag sends no pointerup and would leave the
    // page unclickable.
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("lostpointercapture", end);
      setDragging(false);
      commit(nextWidth);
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
      onPresent: (source: string) =>
        setSlideSession({
          key: viewKey,
          slide: activeSession?.slide ?? 0,
          source,
        }),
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
                onKeyDown={(event) => {
                  if (event.key === "ArrowLeft") commit(width + 32);
                  if (event.key === "ArrowRight") commit(width - 32);
                }}
                className="group absolute inset-y-0 left-0 z-10 w-2 -translate-x-1 cursor-col-resize touch-none"
              >
                <span
                  className={cx(
                    "absolute inset-y-0 left-1 w-px transition-[background-color,width] duration-150",
                    dragging
                      ? "w-0.5 bg-fg/40"
                      : "group-hover:w-0.5 group-hover:bg-fg/25 group-focus-visible:bg-fg/40",
                  )}
                />
              </div>
            )}
            <div
              className={cx("h-full", dragging && "pointer-events-none select-none")}
              style={{ width: expanded ? "100%" : width }}
            >
              <PanelBody
                key={`${common.artifact.id}:${common.artifact.openAt}`}
                {...common}
                expanded={expanded}
                onToggleExpand={() => setExpanded((wasExpanded) => !wasExpanded)}
              />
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
            exit={
              reduce
                ? { opacity: 0 }
                : { y: "100%", transition: { type: "spring", bounce: 0, duration: 0.3 } }
            }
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
