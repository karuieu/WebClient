"use client";

import * as React from "react";
import { PRICING_URL } from "@/app/siteUrl";
import { LIST_FRAME } from "@/components/app/settings/Layout";
import { type SharedLink, type SharedLinkActions, SharedLinks } from "@/components/app/share/SharedLinks";
import { SharedMessages, type SharedMessagesData } from "@/components/app/share/SharedMessages";
import { Button, ButtonLink } from "@/components/kit/Button";
import { Switch } from "@/components/kit/Controls";
import { Dialog } from "@/components/kit/Dialog";
import { Segmented } from "@/components/kit/Segmented";
import { Spinner } from "@/components/kit/Spinner";

export type Expiry = "1" | "7" | "30" | "date" | "never";
export type ShareChoices = { expiry: Expiry; date: string; attachments: boolean };

const EXPIRIES: { value: Expiry; label: string }[] = [
  { value: "1", label: "1 day" },
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "date", label: "Date" },
  { value: "never", label: "Never" },
];

function Choice({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
      <p className="text-[14px] font-medium tracking-[-0.01em]">{label}</p>
      {children}
    </div>
  );
}

interface ShareDialogProps {
  open: boolean;
  onClose: () => void;
  paid: boolean;
  links: SharedLink[] | null;
  linkActions: SharedLinkActions;
  creating: boolean;
  onCreating: (creating: boolean) => void;
  title: string;
  preview: SharedMessagesData;
  hasAttachments: boolean;
  choices: ShareChoices;
  firstDate: string;
  onChoices: (patch: Partial<ShareChoices>) => void;
  saving: boolean;
  onCreate: () => void;
}

export function ShareDialog({
  open,
  onClose,
  paid,
  links,
  linkActions,
  creating,
  onCreating,
  title,
  preview,
  hasAttachments,
  choices,
  firstDate,
  onChoices,
  saving,
  onCreate,
}: ShareDialogProps): React.JSX.Element {
  if (!paid) {
    return (
      <Dialog
        open={open}
        onClose={onClose}
        title="Sharing comes with Pro"
        description="Give someone a link that opens this chat without an account."
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>Close</Button>
            <ButtonLink href={PRICING_URL} arrow>See Pro</ButtonLink>
          </>
        }
      />
    );
  }

  if (!links || (links.length > 0 && !creating)) {
    return (
      <Dialog
        open={open}
        onClose={onClose}
        title="Shared links"
        className="sm:max-w-[34rem]"
        description="Anyone with a whole link can read the chat as it was when you made or updated it. Turning a link off doesn't take back what someone already saved."
        footer={links && (
          <>
            <Button variant="secondary" onClick={() => onCreating(true)}>New link</Button>
            <Button onClick={onClose}>Done</Button>
          </>
        )}
      >
        {links ? <div className={LIST_FRAME}><SharedLinks links={links} {...linkActions} /></div> : <Spinner />}
      </Dialog>
    );
  }

  const { expiry, date, attachments } = choices;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Share this chat"
      className="flex max-h-[calc(100dvh-1rem)] flex-col overflow-y-auto sm:max-w-[40rem]"
      description="Anyone with the whole link can read what you see below. Memory, instructions and thinking stay out, but an answer can repeat something from them, so check it first."
      footer={
        <>
          <Button variant="secondary" onClick={() => (links.length > 0 ? onCreating(false) : onClose())}>
            Cancel
          </Button>
          <Button loading={saving} disabled={expiry === "date" && date < firstDate} onClick={onCreate}>Create link</Button>
        </>
      }
    >
      <div
        data-own-scroll
        tabIndex={0}
        role="region"
        aria-label="What the link shows"
        className="h-[min(22rem,38dvh)] overflow-y-auto rounded-2xl border border-line bg-bg px-4 py-5"
      >
        <p className="mb-6 text-[1.0625rem] font-medium tracking-[-0.015em] [overflow-wrap:anywhere]">{title}</p>
        <SharedMessages {...preview} />
      </div>
      <div className="mt-5 flex flex-col gap-4">
        <Choice label="Expires">
          <Segmented
            id="share-expiry"
            label="When the link expires"
            size="sm"
            options={EXPIRIES}
            value={expiry}
            onChange={(next) => onChoices({ expiry: next })}
          />
          {expiry === "date" && (
            <input
              type="date"
              aria-label="Last day the link works"
              min={firstDate}
              value={date}
              onChange={(event) => onChoices({ date: event.target.value })}
              className="h-10 w-full rounded-xl border border-line-strong bg-bg px-3 text-[14px] dark:[color-scheme:dark]"
            />
          )}
        </Choice>
        {hasAttachments && (
          <Choice label="Photos and files">
            <Switch
              label="Photos and files"
              checked={attachments}
              onChange={(next) => onChoices({ attachments: next })}
            />
          </Choice>
        )}
      </div>
    </Dialog>
  );
}
