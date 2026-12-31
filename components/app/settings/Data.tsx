"use client";

import * as React from "react";
import { Button } from "@/components/kit/Button";
import { Group, Row } from "@/components/app/settings/Layout";
import type { JobState } from "@/lib/chat/backgroundJob";
import type { ExportProgress } from "@/lib/chat/exportChats";
import type { ImportProgress } from "@/lib/chat/importChats";
import { cx } from "@/lib/ui/cx";

type DataSettingsProps = {
  exporting: JobState<ExportProgress>;
  onExport: () => void;
  onStopExport: () => void;
  importing: JobState<ImportProgress>;
  onImport: (files: File[]) => void;
  onStopImport: () => void;
};

const count = (n: number, one: string): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : `${one}s`}`;

const wasOrWere = (n: number, what: string): string => `${n.toLocaleString("en-US")} ${n === 1 ? "was" : "were"} ${what}`;

function sentence(parts: (string | false)[]): string {
  const said = parts.filter(Boolean);
  return said.length ? ` ${said.join(", ")}.` : "";
}

function exportText(job: JobState<ExportProgress>): string {
  if (job.status === "idle" || job.status === "stopped") {
    return "Downloads every chat and photo as a ZIP. The file isn't encrypted.";
  }
  if (job.status === "failed") return job.message;
  const { done, total, unreadable, missingPhotos } = job.progress;
  if (job.status === "running") {
    return `Exporting ${done.toLocaleString("en-US")} of ${count(total, "chat")}. Keep this tab open.`;
  }
  const missing = sentence([
    unreadable > 0 && `${count(unreadable, "message")} couldn't be read`,
    missingPhotos > 0 && `${count(missingPhotos, "photo")} couldn't be read`,
  ]);
  return `Exported ${count(done, "chat")}. The file isn't encrypted.${missing}`;
}

function importText(job: JobState<ImportProgress>): string {
  if (job.status === "idle") return "Adds the chats from a ChatGPT or Claude export, without photos.";
  const { percent, imported, alreadyHere, skipped } = job.progress;
  if (job.status === "running") return `Importing, ${percent}% done. Keep this tab open.`;
  if (job.status === "stopped") {
    return `Stopped after ${count(imported, "chat")}. Import the same file again to continue.`;
  }
  const left = sentence([
    alreadyHere > 0 && wasOrWere(alreadyHere, "already here"),
    skipped.unreadable > 0 && `${skipped.unreadable.toLocaleString("en-US")} couldn't be read`,
    skipped.empty > 0 && wasOrWere(skipped.empty, "empty"),
    skipped.tooLarge > 0 && wasOrWere(skipped.tooLarge, "too long"),
  ]);
  const added = `Added ${count(imported, "chat")}.${left}`;
  if (job.status !== "failed") return added;
  return imported > 0 ? `${job.message} ${added}` : job.message;
}

function JobText({ status, text }: { status: JobState<unknown>["status"]; text: string }) {
  return (
    <span
      role={status === "idle" || status === "running" ? undefined : "status"}
      className={cx("tabular-nums", status === "failed" && "text-danger")}
    >
      {text}
    </span>
  );
}

function JobButton(props: { job: JobState<unknown>; label: string; onStart: () => void; onStop: () => void }) {
  const { job, label, onStart, onStop } = props;
  const running = job.status === "running";
  return (
    <Button variant="secondary" onClick={running ? onStop : onStart} disabled={running && job.stopping}>
      {running ? "Stop" : label}
    </Button>
  );
}

export function DataSettings(props: DataSettingsProps): React.JSX.Element {
  const { exporting, onExport, onStopExport, importing, onImport, onStopImport } = props;
  const picker = React.useRef<HTMLInputElement>(null);
  return (
    <Group>
      <Row
        label="Export chats"
        description={<JobText status={exporting.status} text={exportText(exporting)} />}
        control={<JobButton job={exporting} label="Export" onStart={onExport} onStop={onStopExport} />}
      />
      <Row
        label="Import chats"
        description={<JobText status={importing.status} text={importText(importing)} />}
        control={
          <>
            <input
              ref={picker}
              type="file"
              multiple
              accept=".zip,.json"
              aria-label="Files to import"
              hidden
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = "";
                if (files.length) onImport(files);
              }}
            />
            <JobButton
              job={importing}
              label="Import"
              onStart={() => picker.current?.click()}
              onStop={onStopImport}
            />
          </>
        }
      />
    </Group>
  );
}
