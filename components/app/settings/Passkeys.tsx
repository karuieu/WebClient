"use client";

import * as React from "react";
import { Group, Row } from "@/components/app/settings/Layout";
import { FormAlert } from "@/components/auth/FormAlert";
import { Button } from "@/components/kit/Button";
import { Dialog } from "@/components/kit/Dialog";
import { Field } from "@/components/kit/Field";
import type { Passkey } from "@/lib/account/passkeys";

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

type PasskeysGroupProps = {
  passkeys: Passkey[] | null;
  supported: boolean;
  onAdd: () => void;
  onRemove: (passkey: Passkey) => void;
};

export function PasskeysGroup({ passkeys, supported, onAdd, onRemove }: PasskeysGroupProps): React.JSX.Element {
  return (
    <Group title="Passkeys">
      <Row
        label="Sign in with a passkey"
        description={supported
          ? "Use your fingerprint, face or PIN instead of your password."
          : "This browser doesn't support passkeys."}
        control={supported && passkeys !== null && (
          <Button variant="secondary" aria-label="Add a passkey" onClick={onAdd}>
            Add
          </Button>
        )}
      />
      {passkeys?.map((passkey) => (
        <Row
          key={passkey.id}
          label={passkey.name}
          description={passkey.last_used_at
            ? `Last used ${formatDate(passkey.last_used_at)}`
            : `Added ${formatDate(passkey.created_at)}`}
          control={
            <Button
              variant="ghost"
              className="text-muted hover:text-fg"
              aria-label={`Remove ${passkey.name}`}
              onClick={() => onRemove(passkey)}
            >
              Remove
            </Button>
          }
        />
      ))}
    </Group>
  );
}

type AddPasskeyDialogProps = {
  open: boolean;
  twoFactor: boolean;
  error?: string | null;
  loading?: boolean;
  onSubmit: (password: string, code?: string) => void;
  onClose: () => void;
};

export function AddPasskeyDialog(
  { open, twoFactor, error, loading, onSubmit, onClose }: AddPasskeyDialogProps,
): React.JSX.Element {
  const formId = React.useId();
  const [password, setPassword] = React.useState("");
  const [code, setCode] = React.useState("");

  React.useEffect(() => {
    if (!open) {
      setPassword("");
      setCode("");
    }
  }, [open]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add a passkey"
      description="It opens your chats without your password or a 2FA code."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={loading} disabled={!password || (twoFactor && !code.trim())}>
            Continue
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(password, twoFactor ? code.trim() : undefined);
        }}
      >
        <FormAlert message={error} />
        <Field
          id={`${formId}-password`}
          label="Your password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          data-autofocus
        />
        {twoFactor && (
          <Field
            id={`${formId}-code`}
            label="2FA code"
            placeholder="6 digits or a backup code"
            autoComplete="one-time-code"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={11}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        )}
      </form>
    </Dialog>
  );
}

type WithoutPrfDialogProps = {
  open: boolean;
  provider?: string;
  onAnswer: (accepted: boolean) => void;
};

export function WithoutPrfDialog({ open, provider, onAnswer }: WithoutPrfDialogProps): React.JSX.Element {
  return (
    <Dialog
      open={open}
      onClose={() => onAnswer(false)}
      title="Add this passkey anyway?"
      description={`${provider ?? "This provider"} doesn't support PRF, the safer way to lock your chats. ` +
        `Anyone who gets into your ${provider ?? "passkeys"} will be able to read them.`}
      footer={
        <>
          <Button variant="secondary" onClick={() => onAnswer(false)}>
            Cancel
          </Button>
          <Button onClick={() => onAnswer(true)}>Add anyway</Button>
        </>
      }
    />
  );
}

type RemovePasskeyDialogProps = {
  passkey: Passkey | null;
  loading?: boolean;
  onConfirm: () => void;
  onClose: () => void;
};

export function RemovePasskeyDialog(
  { passkey, loading, onConfirm, onClose }: RemovePasskeyDialogProps,
): React.JSX.Element {
  return (
    <Dialog
      open={passkey !== null}
      onClose={onClose}
      title="Remove this passkey?"
      description={`${passkey?.name ?? "It"} will no longer sign you in to Karui.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" loading={loading} onClick={onConfirm}>
            Remove
          </Button>
        </>
      }
    />
  );
}
