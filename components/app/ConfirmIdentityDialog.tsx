"use client";

import * as React from "react";
import { SecondFactorField } from "@/components/app/SecondFactorField";
import { Button } from "@/components/kit/Button";
import { Dialog } from "@/components/kit/Dialog";
import { Field } from "@/components/kit/Field";
import { useChanged } from "@/components/kit/useChanged";

interface ConfirmIdentityDialogProps {
  open: boolean;
  check: "password" | "two_factor";
  purpose?: "delete" | "settings";
  error?: string | null;
  loading?: boolean;
  onConfirm: (secret: string) => void;
  onClose: () => void;
}

/** Asked when the server wants a fresh confirmation before a deletion; one covers the next five minutes. */
export function ConfirmIdentityDialog({
  open,
  check,
  purpose = "delete",
  error,
  loading,
  onConfirm,
  onClose,
}: ConfirmIdentityDialogProps): React.JSX.Element {
  const formId = React.useId();
  const [secret, setSecret] = React.useState("");
  if (useChanged(open) && !open) setSecret("");

  const password = check === "password";
  const ready = !!secret.trim();
  const goal = purpose === "settings" ? "to change what deleting asks for." : "to delete this.";

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Confirm it's you"
      description={`Enter your ${password ? "password" : "2FA code"} ${goal}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={loading} disabled={!ready}>
            Confirm
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) onConfirm(secret);
        }}
      >
        {password ? (
          <Field
            id={`${formId}-password`}
            label="Password"
            type="password"
            autoComplete="current-password"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            error={error}
            data-autofocus
          />
        ) : (
          <SecondFactorField id={`${formId}-code`} value={secret} onChange={setSecret} error={error} />
        )}
        <p className="text-[12.5px] leading-relaxed text-muted">
          Deleting won&apos;t ask again for the next 5 minutes.
        </p>
      </form>
    </Dialog>
  );
}
