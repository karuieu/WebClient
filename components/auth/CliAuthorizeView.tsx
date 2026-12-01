"use client";

import type { ReactElement } from "react";
import { FormAlert, PendingStatus } from "@/components/auth/FormAlert";
import { Button } from "@/components/kit/Button";
import { Field } from "@/components/kit/Field";
import { Check } from "@/components/kit/icons";
import { Rise } from "@/components/kit/Rise";

// What the backend lets the issued token do; a change to its allowed routes or lifetime has to change this text.
const PERMISSIONS = [
  "See your account details, such as your name, email and plan",
  "See the available models and your usage limits",
  "Send messages to AI models, which count toward your limits",
];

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
        <h1 className="text-title text-balance">Authorize access</h1>
      </Rise>
      <Rise delay={0.06}>
        <p className="mt-4 text-pretty text-[1.0625rem] leading-relaxed text-muted">
          Enter your one-time code. Continue only if you started this request yourself.
        </p>
        <p className="mt-4 text-sm text-muted">
          Signed in as <strong className="font-medium text-fg [overflow-wrap:anywhere]">{email}</strong>
        </p>
        <h2 className="mt-8 text-sm font-medium tracking-[-0.01em]">Permissions</h2>
        <ul className="mt-3 flex flex-col gap-2.5 text-sm leading-snug text-muted">
          {PERMISSIONS.map((permission) => (
            <li key={permission} className="flex items-start gap-2.5">
              <Check className="mt-px shrink-0 text-fg" />
              {permission}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm leading-relaxed text-muted">
          It can’t open your saved chats or change your account. Access ends after 24 hours, or sooner if you change your
          password.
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
              Allow access
            </Button>
            <PendingStatus text={submitting ? "Authorizing…" : undefined} />
          </div>
        </form>
      </Rise>
    </div>
  );
}
