"use client";

import * as React from "react";
import { Group, Row } from "@/components/app/settings/Layout";
import { Button } from "@/components/kit/Button";
import { Dialog } from "@/components/kit/Dialog";
import { Field } from "@/components/kit/Field";
import { useChanged } from "@/components/kit/useChanged";

const WORD = "DELETE";

export type Deletion = "data" | "account";

type DangerSettingsProps = {
  asking: Deletion | null;
  onAsk: (deletion: Deletion | null) => void;
  error?: string | null;
  loading?: boolean;
  onDeleteData: (password: string) => void;
  accountRequested?: boolean;
  onRequestAccountDeletion: (password: string) => void;
};

export function DangerSettings(p: DangerSettingsProps): React.JSX.Element {
  const dialog = { error: p.error, loading: p.loading, onClose: () => p.onAsk(null) };
  return (
    <>
      <Group>
        <Row
          label="Delete all data"
          description="Removes every chat, project and memory file. Your account and plan stay."
          control={<DeleteButton label="Delete all data" onClick={() => p.onAsk("data")} />}
        />
        <Row
          label="Delete account"
          description="Removes your account and everything in it, and ends a paid plan right away."
          control={<DeleteButton label="Delete account" onClick={() => p.onAsk("account")} />}
        />
      </Group>
      <DeleteDataDialog {...dialog} open={p.asking === "data"} onSubmit={p.onDeleteData} />
      <DeleteAccountDialog
        {...dialog}
        open={p.asking === "account"}
        requested={p.accountRequested}
        onSubmit={p.onRequestAccountDeletion}
      />
    </>
  );
}

function DeleteButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button variant="dangerGhost" aria-label={label} onClick={onClick}>
      Delete
    </Button>
  );
}

type DeletionDialogProps = {
  open: boolean;
  error?: string | null;
  loading?: boolean;
  onSubmit: (password: string) => void;
  onClose: () => void;
};

function DeleteDataDialog({ open, error, loading, onSubmit, onClose }: DeletionDialogProps) {
  const formId = React.useId();
  const [password, setPassword] = React.useState("");
  const [word, setWord] = React.useState("");
  const ready = !!password && word === WORD;
  if (useChanged(open) && !open) {
    setPassword("");
    setWord("");
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Delete all data?"
      description="Every chat, project and memory file goes, with your custom instructions and your name. This can't be undone."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="danger" disabled={!ready} loading={loading}>
            Delete all data
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) onSubmit(password);
        }}
      >
        <Field
          id={`${formId}-password`}
          label="Password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={error}
          data-autofocus
        />
        <Field
          id={`${formId}-word`}
          label={`Type ${WORD} to confirm`}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          value={word}
          onChange={(e) => setWord(e.target.value)}
        />
      </form>
    </Dialog>
  );
}

function DeleteAccountDialog(
  { open, requested, error, loading, onSubmit, onClose }: DeletionDialogProps & { requested?: boolean },
) {
  const formId = React.useId();
  const [password, setPassword] = React.useState("");
  if (useChanged(open) && !open) setPassword("");

  if (requested) {
    return (
      <Dialog
        open={open}
        onClose={onClose}
        step="sent"
        title="Check your inbox"
        description="Open the link we sent you to finish. Until then nothing is deleted."
        footer={<Button onClick={onClose}>Done</Button>}
      />
    );
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      step="password"
      title="Delete your account?"
      description="We'll email you a link. Nothing is deleted until you confirm on the page it opens."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} disabled={!password} loading={loading}>
            Email me a link
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          if (password) onSubmit(password);
        }}
      >
        <Field
          id={`${formId}-password`}
          label="Password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={error}
          data-autofocus
        />
      </form>
    </Dialog>
  );
}
