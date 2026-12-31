"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { DocumentPaper, SlideDeck } from "@/components/app/chat/ArtifactPanel";
import { RunningSite } from "@/components/app/chat/RunningSite";
import { NumberedTextArea } from "@/components/app/NumberedTextArea";
import { useModalFocus } from "@/components/kit/Dialog";
import { X } from "@/components/kit/icons";
import { codeLanguageOf, pageNonce, runningPage, runsScript, toDocument } from "@/lib/artifacts/artifacts";
import type { SharedArtifact } from "@/lib/share/sharedChat";

function Stage({ artifact }: { artifact: SharedArtifact }): React.JSX.Element {
  const { title, type, path, content } = artifact;
  const runs = runsScript({ type, content });
  const document = React.useMemo(() => {
    if (type === "code" || type === "slides") return "";
    return runs ? runningPage({ title, content }, { nonce: pageNonce() }) : toDocument({ title, type, content });
  }, [runs, title, type, content]);

  if (type === "code") {
    return <NumberedTextArea label={title} value={content} readOnly language={codeLanguageOf(path).prism} />;
  }
  if (type === "slides") return <SlideDeck title={title} source={content} />;
  if (runs) return <RunningSite title={title} document={document} />;
  return <DocumentPaper title={title} document={document} note={type === "markdown"} />;
}

export default function SharedArtifactViewer({
  artifact,
  onClose,
}: {
  artifact: SharedArtifact;
  onClose: () => void;
}): React.ReactPortal {
  const panelRef = React.useRef<HTMLDivElement>(null);
  const trapTab = useModalFocus(true, panelRef);

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex justify-center font-sans text-fg sm:p-6"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return trapTab(event);
        event.stopPropagation();
        onClose();
      }}
    >
      <div aria-hidden="true" onClick={onClose} className="absolute inset-0 bg-black/40 backdrop-blur-[3px]" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={artifact.title}
        className="relative flex size-full max-w-[72rem] flex-col overflow-hidden bg-surface pt-[env(safe-area-inset-top)] shadow-soft sm:rounded-[22px] sm:border sm:border-line"
      >
        <div className="flex h-14 shrink-0 items-center gap-3 border-b border-line pl-5 pr-2">
          <div className="min-w-0 flex-1">
            <p className="truncate text-[14px] font-medium tracking-[-0.01em]">{artifact.title}</p>
            <p className="truncate font-mono text-[11px] text-muted">From a shared chat, not made by Karui</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-muted transition-colors duration-150 hover:bg-surface-2 hover:text-fg"
          >
            <X className="size-[18px]" />
          </button>
        </div>
        <div className="relative flex min-h-0 flex-1 flex-col">
          <Stage artifact={artifact} />
        </div>
      </div>
    </div>,
    document.body,
  );
}
