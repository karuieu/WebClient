"use client";

import * as React from "react";
import { Bookmark, ChevronDown } from "@/components/kit/icons";
import { Menu, type MenuItem } from "@/components/kit/Menu";
import { Spinner } from "@/components/kit/Spinner";
import { useNow } from "@/components/kit/useMounted";
import {
  type ArtifactType,
  codeLanguageOf,
  pageNonce,
  runningPage,
  runsScript,
  toDocument,
} from "@/lib/artifacts/artifacts";
import { cx } from "@/lib/ui/cx";
import { exactStamp } from "@/components/app/ChatsView";
import { DocumentPaper, SlideDeck } from "@/components/app/chat/ArtifactPanel";
import { RunningSite } from "@/components/app/chat/RunningSite";
import { NumberedTextArea } from "@/components/app/NumberedTextArea";

export type FileVersionItem = {
  id: string;
  number: number;
  savedAt: string;
  size: number;
  kept: boolean;
};

export type FileVersionsProps = {
  list: FileVersionItem[] | null;
  error: boolean;
  viewing: { version: FileVersionItem; content: string | null; error: boolean } | null;
  restoring: boolean;
  onLoad: () => void;
  onView: (v: FileVersionItem | null) => void;
  onRestore: (v: FileVersionItem) => void;
  onDelete: (v: FileVersionItem) => void;
  onKeep: () => void;
};

type CurrentVersion = { number: number; kept: boolean };

const smallButton =
  "flex h-7 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[12.5px] font-medium transition-[opacity,background-color,transform] duration-150 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-40";

const note = (text: React.ReactNode) => (
  <p className="flex items-center gap-2 text-[12.5px] leading-relaxed text-muted">{text}</p>
);

export function versionMenuItems(
  current: CurrentVersion,
  canKeep: boolean,
  p: FileVersionsProps,
  now: Date | null,
): MenuItem[] {
  const shown = p.viewing?.version.number ?? current.number;
  const items: MenuItem[] = [
    { type: "header", content: <p className="text-label text-muted">Versions</p> },
    {
      label: `v${current.number}`,
      hint: current.kept ? "now · kept" : "now",
      checked: shown === current.number,
      onSelect: () => p.onView(null),
    },
  ];
  if (p.error) {
    items.push({ type: "header", content: note("Earlier versions couldn't be loaded.") });
    items.push({ label: "Try again", onSelect: p.onLoad });
  } else if (p.list === null) {
    items.push({
      type: "header",
      content: note(
        <>
          <Spinner className="size-3" />Loading earlier versions…
        </>,
      ),
    });
  } else if (p.list.length === 0) {
    items.push({ type: "header", content: note("Each save makes a new version. The last five stay here.") });
  } else {
    for (const version of p.list) {
      const hint = [now && exactStamp(version.savedAt, now), version.kept && "kept"].filter(Boolean).join(" · ");
      items.push({
        label: `v${version.number}`,
        hint,
        checked: shown === version.number,
        onSelect: () => p.onView(version),
      });
    }
  }
  if (canKeep && !current.kept) {
    items.push({ type: "separator" });
    items.push({
      label: `Keep v${current.number}`,
      icon: <Bookmark className="size-3.5" />,
      onSelect: p.onKeep,
    });
  }
  return items;
}

interface VersionPickerProps {
  current: CurrentVersion;
  canKeep: boolean;
  p: FileVersionsProps;
}

export function VersionPicker({ current, canKeep, p }: VersionPickerProps): React.JSX.Element {
  const now = useNow();
  const shown = p.viewing?.version.number ?? current.number;
  return (
    <Menu
      label="Versions"
      panelClassName="min-w-[240px]"
      items={versionMenuItems(current, canKeep, p, now)}
      onOpenChange={(open) => open && p.onLoad()}
    >
      {({ open, triggerProps }) => (
        <button
          {...triggerProps}
          aria-label={`Version ${shown}. Show another version`}
          className={cx(
            "flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 font-mono text-[12px] tracking-[-0.01em] transition-[background-color,color,transform] duration-150 active:scale-[0.97]",
            open ? "bg-surface-2 text-fg" : "text-fg hover:bg-surface-2",
          )}
        >
          v{shown}
          <ChevronDown
            className={cx(
              "size-3.5 text-muted transition-transform duration-300 ease-out-soft",
              open && "rotate-180",
            )}
          />
        </button>
      )}
    </Menu>
  );
}

interface VersionPaperProps {
  name: string;
  type: ArtifactType;
  viewing: NonNullable<FileVersionsProps["viewing"]>;
  onRetry: () => void;
  frameRef?: React.Ref<HTMLIFrameElement>;
}

export function VersionPaper({
  name,
  type,
  viewing,
  onRetry,
  frameRef,
}: VersionPaperProps): React.JSX.Element {
  const { version, content } = viewing;
  const runs = React.useMemo(() => content !== null && runsScript({ type, content }), [content, type]);
  const document = React.useMemo(() => {
    if (content === null || type === "code" || type === "slides") return "";
    return runs
      ? runningPage({ title: name, content }, { nonce: pageNonce() })
      : toDocument({ title: name, type, content });
  }, [content, name, runs, type]);

  if (viewing.error) {
    return (
      <div className="px-4 pt-4" role="alert">
        <p className="text-[13px] leading-relaxed text-muted">
          v{version.number} couldn&apos;t be opened or decrypted.
        </p>
        <button
          type="button"
          onClick={onRetry}
          className={cx(smallButton, "mt-3 text-fg ring-1 ring-inset ring-line-strong hover:bg-surface-2/70")}
        >
          Try again
        </button>
      </div>
    );
  }
  if (content === null) {
    return (
      <div className="flex flex-col gap-2.5 px-4 pt-4" aria-label={`Opening v${version.number}`}>
        {[92, 78, 85, 60, 88].map((w, i) => (
          <span
            key={i}
            className="h-2.5 animate-pulse rounded-full bg-surface-2"
            style={{ width: `${w}%` }}
          />
        ))}
      </div>
    );
  }
  if (type === "code") {
    return (
      <NumberedTextArea
        label={`${name}, v${version.number}`}
        value={content}
        readOnly
        language={codeLanguageOf(name).prism}
      />
    );
  }
  const title = `${name}, v${version.number}`;
  let paper = <DocumentPaper title={title} document={document} frameRef={frameRef} note={type === "markdown"} />;
  if (type === "slides") paper = <SlideDeck title={title} source={content} frameRef={frameRef} />;
  if (runs) paper = <RunningSite title={title} document={document} />;
  return <div className={cx("min-h-0 flex-1", type === "slides" && "p-3")}>{paper}</div>;
}
