"use client";

import type { ReactElement } from "react";
import { FormAlert, PendingStatus } from "@/components/auth/FormAlert";
import { Button } from "@/components/kit/Button";
import { Field } from "@/components/kit/Field";
import { Rise } from "@/components/kit/Rise";

export function CliAuthorizeView({
  email,
  code,
  error,
  submitting,
  canApprove,
  onChange,
  onApprove,
}: {
  email: string;
  code: string;
  error?: string;
  submitting: boolean;
  canApprove: boolean;
  onChange: (value: string) => void;
  onApprove: () => void;
}): ReactElement {
  return (
    <div>
      <Rise>
        <h1 className="text-title text-balance">Approve CLI sign-in</h1>
      </Rise>
      <Rise delay={0.06}>
        <p className="mt-4 text-pretty text-[1.0625rem] leading-relaxed text-muted">
          Enter the one-time code shown in your terminal. Only approve a sign-in you started.
        </p>
        <p className="mt-4 text-sm text-muted">
          Signed in as <strong className="font-medium text-fg [overflow-wrap:anywhere]">{email}</strong>
        </p>
      </Rise>
      <Rise delay={0.12}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onApprove();
          }}
          className="mt-10 flex flex-col gap-5"
        >
          <FormAlert message={error} />
          <Field
            id="cli-user-code"
            label="One-time code"
            value={code}
            onChange={(event) => onChange(event.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            readOnly={submitting}
            // The default width of 20 characters in this font is wider than the column on a 320px screen.
            size={9}
            className="font-mono"
          />
          <div className="mt-3 flex flex-col gap-3">
            <Button type="submit" size="lg" loading={submitting} disabled={!canApprove}>
              Approve sign-in
            </Button>
            <PendingStatus text={submitting ? "Approving sign-in…" : undefined} />
          </div>
        </form>
      </Rise>
    </div>
  );
}
