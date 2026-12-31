"use client";

import * as React from "react";
import Image from "next/image";
import { Download, FileText, RotateCcw } from "@/components/kit/icons";
import { Spinner } from "@/components/kit/Spinner";
import { AttachmentViewer } from "@/components/app/chat/AttachmentViewer";
import { type PhotoSource, usePhoto } from "@/components/app/chat/Photo";
import { base64ToUint8Array } from "@/lib/account/crypto";
import { downloadBlob } from "@/lib/artifacts/artifacts";
import { cx } from "@/lib/ui/cx";

const roundButton =
  "grid size-8 shrink-0 cursor-pointer place-items-center rounded-full text-muted transition-[background-color,color,opacity,transform] duration-150 hover:bg-surface hover:text-fg active:scale-[0.92] focus-visible:outline-2 focus-visible:outline-fg disabled:pointer-events-none";

function downloadPicture(src: string, name: string): void {
  downloadBlob(new Blob([base64ToUint8Array(src.slice(src.indexOf(",") + 1))], { type: "image/png" }), name);
}

function Chart({ chart, onOpen }: { chart: PhotoSource; onOpen: () => void }) {
  const { src, failed, retry } = usePhoto(chart, true);
  if (!src) {
    return (
      <button
        type="button"
        onClick={retry}
        disabled={!failed}
        aria-label={failed ? undefined : `Loading ${chart.name}`}
        className="flex aspect-[4/3] w-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl border border-line bg-surface text-[13px] text-muted disabled:cursor-default"
      >
        {failed ? (
          <>
            <RotateCcw className="size-3.5" />
            Couldn&apos;t load this chart. Try again
          </>
        ) : <Spinner />}
      </button>
    );
  }
  return (
    <div className="group/chart relative">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Preview ${chart.name}`}
        className="block w-full cursor-pointer overflow-hidden rounded-2xl border border-line bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg"
      >
        <Image unoptimized loading="eager" src={src} alt="" width={0} height={0} className="h-auto w-full" />
      </button>
      <button
        type="button"
        aria-label={`Download ${chart.name}`}
        title="Download"
        onClick={() => downloadPicture(src, chart.name)}
        className={cx(
          roundButton,
          "absolute right-2 top-2 border border-line bg-elevated focus-visible:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/chart:opacity-100",
        )}
      >
        <Download className="size-3.5" />
      </button>
    </div>
  );
}

export function Charts({ charts }: { charts: PhotoSource[] }): React.JSX.Element | null {
  const [previewed, setPreviewed] = React.useState<number | null>(null);
  if (charts.length === 0) return null;
  return (
    <div className="my-5 flex flex-col gap-3">
      {charts.map((chart, i) => <Chart key={i} chart={chart} onOpen={() => setPreviewed(i)} />)}
      <AttachmentViewer
        attachments={charts.map((chart) => ({ kind: "image" as const, ...chart }))}
        index={previewed}
        onIndexChange={setPreviewed}
        onClose={() => setPreviewed(null)}
      />
    </div>
  );
}

export type MadeFileData = { id: string; name: string; size: string; open: () => Promise<Blob> };

export function MadeFile({ file }: { file: MadeFileData }): React.JSX.Element {
  const [state, setState] = React.useState<"ready" | "loading" | "failed">("ready");
  const download = async (): Promise<void> => {
    setState("loading");
    try {
      downloadBlob(await file.open(), file.name);
      setState("ready");
    } catch {
      setState("failed");
    }
  };
  return (
    <div className="my-3 flex items-center gap-3 rounded-2xl border border-line bg-elevated py-2.5 pl-4 pr-2.5 shadow-soft">
      <FileText className="size-4 shrink-0 text-muted" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-medium tracking-[-0.01em]" title={file.name}>{file.name}</p>
        <p role="status" className={cx("font-mono text-[11.5px]", state === "failed" ? "text-danger" : "text-muted")}>
          {state === "failed" ? "Couldn't load this file. Try again." : file.size}
        </p>
      </div>
      <button
        type="button"
        aria-label={`Download ${file.name}`}
        title="Download"
        onClick={() => void download()}
        disabled={state === "loading"}
        className={roundButton}
      >
        {state === "loading" ? <Spinner className="size-3.5" /> : <Download className="size-3.5" />}
      </button>
    </div>
  );
}
