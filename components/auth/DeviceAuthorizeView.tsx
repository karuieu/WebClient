"use client";

import { useId, useState, type ReactElement } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { FormAlert, PendingStatus } from "@/components/auth/FormAlert";
import { Button } from "@/components/kit/Button";
import { Field } from "@/components/kit/Field";
import { Check, ChevronDown } from "@/components/kit/icons";
import { Rise } from "@/components/kit/Rise";
import { cx } from "@/lib/ui/cx";

const SHOWN_AT_FIRST = 3;

function PermissionList({ permissions }: { permissions: string[] }): ReactElement {
  return (
    <ul className="flex flex-col gap-2.5 pt-2.5 text-sm leading-snug text-muted">
      {permissions.map((permission) => (
        <li key={permission} className="flex items-start gap-2.5">
          <Check className="mt-px shrink-0 text-fg" />
          {permission}
        </li>
      ))}
    </ul>
  );
}

function Permissions({ permissions }: { permissions: string[] }): ReactElement {
  const [open, setOpen] = useState(false);
  const reduce = useReducedMotion();
  const id = useId();
  // A button in place of a single permission would save no room.
  const shown = permissions.length > SHOWN_AT_FIRST + 1 ? SHOWN_AT_FIRST : permissions.length;
  const rest = permissions.slice(shown);
  return (
    <>
      <PermissionList permissions={permissions.slice(0, shown)} />
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={id}
            initial={reduce ? { opacity: 0 } : { height: 0, opacity: 0 }}
            animate={reduce ? { opacity: 1 } : { height: "auto", opacity: 1 }}
            exit={reduce ? { opacity: 0 } : { height: 0, opacity: 0 }}
            transition={{ type: "spring", bounce: 0, duration: 0.35 }}
            className="overflow-hidden"
          >
            <PermissionList permissions={rest} />
          </motion.div>
        )}
      </AnimatePresence>
      {rest.length > 0 && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className="mt-1.5 flex h-9 cursor-pointer items-center gap-1.5 text-sm font-medium text-muted transition-colors duration-150 hover:text-fg"
        >
          {open ? "Show less" : `+${rest.length} more`}
          <ChevronDown
            className={cx("size-3.5 transition-transform duration-300 ease-out-soft", open && "rotate-180")}
          />
        </button>
      )}
    </>
  );
}

export function DeviceAuthorizeView({
  email,
  permissions,
  code,
  error,
  submitting,
  canApprove,
  onChange,
  onApprove,
}: {
  email: string;
  permissions: string[];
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
        <Permissions permissions={permissions} />
        <p className="mt-6 text-pretty text-sm leading-snug text-muted">
          Access lasts 30 days. Changing your password ends it sooner, on every device.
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
            id="user-code"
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
