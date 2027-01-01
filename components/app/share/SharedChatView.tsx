"use client";

import * as React from "react";
import Link from "next/link";
import { LANDING_URL } from "@/app/siteUrl";
import { SystemState } from "@/components/app/SystemState";
import { SharedMessages, type SharedMessagesData } from "@/components/app/share/SharedMessages";
import { AuthShell } from "@/components/auth/AuthShell";
import { Button } from "@/components/kit/Button";
import { Dialog } from "@/components/kit/Dialog";
import { Flag } from "@/components/kit/icons";
import { Logo } from "@/components/kit/Logo";
import { Spinner } from "@/components/kit/Spinner";
import { ThemeToggle } from "@/components/kit/ThemeToggle";
import type { ReportReason } from "@/lib/share/openShare";

const REASONS: { value: ReportReason; label: string }[] = [
  { value: "scam", label: "Scam or phishing" },
  { value: "malware", label: "Harmful code or commands" },
  { value: "illegal", label: "Illegal content" },
  { value: "personal", label: "Someone's private data" },
  { value: "other", label: "Something else" },
];

const REPORT_EMAIL = "admin@karui.eu";

function ReportDialog({
  open,
  sending,
  onClose,
  onReport,
}: {
  open: boolean;
  sending: boolean;
  onClose: () => void;
  onReport: (reason: ReportReason) => void;
}): React.JSX.Element {
  const [reason, setReason] = React.useState<ReportReason | null>(null);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Report this link"
      description={
        <>
          The key is in the link, so Karui can&apos;t open this chat. If we should read it, email the whole
          link to <a href={`mailto:${REPORT_EMAIL}`} className="text-fg underline underline-offset-[3px]">{REPORT_EMAIL}</a>.
        </>
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={!reason} loading={sending} onClick={() => reason && onReport(reason)}>Report</Button>
        </>
      }
    >
      <fieldset className="flex flex-col">
        <legend className="sr-only">What is wrong</legend>
        {REASONS.map(({ value, label }) => (
          <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3 text-[14px]">
            <input
              type="radio"
              name="reason"
              value={value}
              checked={reason === value}
              onChange={() => setReason(value)}
              className="size-4 accent-current"
            />
            {label}
          </label>
        ))}
      </fieldset>
    </Dialog>
  );
}

export type SharedChatState =
  | { state: "loading" }
  | { state: "unavailable" }
  | { state: "failed"; onRetry: () => void }
  | { state: "open"; title: string; messages: SharedMessagesData };

export function SharedChatView({
  chat,
  report,
}: {
  chat: SharedChatState;
  report: { open: boolean; sending: boolean; onOpenChange: (open: boolean) => void; onReport: (reason: ReportReason) => void };
}): React.JSX.Element {
  if (chat.state === "loading") {
    return (
      <div className="grid min-h-dvh place-items-center" role="status" aria-label="Opening the chat">
        <Spinner />
      </div>
    );
  }
  if (chat.state !== "open") {
    return (
      <AuthShell>
        {chat.state === "unavailable" ? (
          <SystemState
            title="This link"
            titleMuted="doesn't work."
            text="It was turned off or has expired, or part of the address is missing."
          />
        ) : (
          <SystemState
            title="This chat"
            titleMuted="didn't load."
            text="Check your connection and try again."
            actions={<Button size="lg" onClick={chat.onRetry}>Try again</Button>}
          />
        )}
      </AuthShell>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col bg-bg text-fg">
      <header className="sticky top-0 z-20 border-b border-line bg-bg/80 backdrop-blur-xl backdrop-saturate-150">
        <div className="mx-auto flex h-14 max-w-[46rem] items-center gap-3 px-4 sm:px-6">
          <Link href={LANDING_URL} aria-label="Karui home" className="rounded-lg">
            <Logo />
          </Link>
          <span className="flex-1 border-l border-line-strong pl-3 text-[13px] text-muted">Shared chat</span>
          <Button variant="ghost" onClick={() => report.onOpenChange(true)}>
            <Flag className="size-3.5" />
            Report
          </Button>
          <ThemeToggle />
        </div>
      </header>
      <main className="mx-auto w-full max-w-[46rem] flex-1 px-4 pb-20 pt-8 sm:px-6">
        <p className="rounded-2xl border border-line bg-surface px-4 py-3 text-pretty text-[13.5px] leading-relaxed text-muted">
          Someone shared this AI chat with you. Karui didn&apos;t write or check it. Don&apos;t run a command or
          type a password because it tells you to.
        </p>
        <h1 className="mb-10 mt-8 text-balance text-[1.5rem] font-medium leading-tight tracking-[-0.025em] [overflow-wrap:anywhere]">
          {chat.title}
        </h1>
        <SharedMessages {...chat.messages} />
      </main>
      <ReportDialog
        open={report.open}
        sending={report.sending}
        onClose={() => report.onOpenChange(false)}
        onReport={report.onReport}
      />
    </div>
  );
}
