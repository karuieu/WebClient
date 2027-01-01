"use client";

import * as React from "react";
import { Button } from "@/components/kit/Button";
import { CopyButton } from "@/components/kit/CopyButton";
import { Dialog } from "@/components/kit/Dialog";
import { Checkbox, Field } from "@/components/kit/Field";
import { Download } from "@/components/kit/icons";
import { QrCode } from "@/components/kit/QrCode";
import { RecoveryPhrase } from "@/components/kit/RecoveryPhrase";
import { Segmented } from "@/components/kit/Segmented";
import { SecondFactorField } from "@/components/app/SecondFactorField";
import { Group, Row } from "@/components/app/settings/Layout";

export type TwoFactorStatus = { enabled: boolean; enabledAt?: string | null; backupCodesLeft?: number };
export type RecoveryStatus = { enabled: boolean; createdAt?: string | null };

function OnBadge() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line-strong px-2 py-[3px] font-mono text-[10.5px] leading-none text-fg">
      <span className="size-1.5 rounded-full bg-ok" />
      ON
    </span>
  );
}

export type DeleteAction = "chats" | "projects" | "memory" | "skills" | "library";
export type DeleteCheck = "none" | "password" | "two_factor";
export type DeleteChecks = Record<DeleteAction, DeleteCheck>;

const DELETE_ACTIONS: { id: DeleteAction; label: string }[] = [
  { id: "chats", label: "Chats" },
  { id: "projects", label: "Projects" },
  { id: "memory", label: "Memory" },
  { id: "skills", label: "Skills" },
  { id: "library", label: "Library files" },
];

const CHECK_TEXT: Record<DeleteCheck | "custom", string> = {
  none: "Deleting doesn't ask for anything.",
  password: "Deleting asks for your password.",
  two_factor: "Deleting asks for a code from your authenticator app.",
  custom: "Each kind of deletion asks for what you pick below.",
};

function checkOptions(twoFactorOn: boolean) {
  return [
    { value: "none" as const, label: "None" },
    { value: "password" as const, label: "Password" },
    { value: "two_factor" as const, label: "2FA", disabled: !twoFactorOn },
  ];
}

type DeleteChecksGroupProps = {
  checks: DeleteChecks | null;
  twoFactorOn: boolean;
  onChange: (checks: DeleteChecks) => void;
};

function DeleteChecksGroup({ checks, twoFactorOn, onChange }: DeleteChecksGroupProps) {
  const [customising, setCustomising] = React.useState(false);

  const values = checks ? new Set(Object.values(checks)) : null;
  const shared = values?.size === 1 ? [...values][0] : null;
  const mode = customising || !shared ? "custom" : shared;
  const setAll = (check: DeleteCheck) =>
    onChange(Object.fromEntries(DELETE_ACTIONS.map((action) => [action.id, check])) as DeleteChecks);

  return (
    <Group title="Deleting">
      <Row label="Ask before deleting" description={CHECK_TEXT[mode]}>
        {checks && (
          <Segmented
            id="delete-checks"
            label="Ask before deleting"
            size="sm"
            className="sm:max-w-sm"
            options={[...checkOptions(twoFactorOn), { value: "custom" as const, label: "Custom" }]}
            value={mode}
            onChange={(nextMode) => {
              setCustomising(nextMode === "custom");
              if (nextMode !== "custom") setAll(nextMode);
            }}
          />
        )}
      </Row>
      {checks &&
        mode === "custom" &&
        DELETE_ACTIONS.map((action) => (
          <Row
            key={action.id}
            label={action.label}
            control={
              <Segmented
                id={`delete-check-${action.id}`}
                label={`Ask before deleting ${action.label.toLowerCase()}`}
                size="sm"
                options={checkOptions(twoFactorOn)}
                value={checks[action.id]}
                onChange={(v) => onChange({ ...checks, [action.id]: v })}
              />
            }
          />
        ))}
    </Group>
  );
}

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

type SecuritySettingsProps = {
  twoFactor: TwoFactorStatus | null;
  recovery: RecoveryStatus | null;
  passkeys: React.ReactNode;
  devices: React.ReactNode;
  onSetUp: () => void;
  onTurnOff: () => void;
  onNewCodes: () => void;
  onCreateRecovery: () => void;
  onChangePassword: () => void;
  deleteChecks: DeleteChecks | null;
  onDeleteChecks: (checks: DeleteChecks) => void;
};

export function SecuritySettings({
  twoFactor,
  recovery,
  passkeys,
  devices,
  onSetUp,
  onTurnOff,
  onNewCodes,
  onCreateRecovery,
  onChangePassword,
  deleteChecks,
  onDeleteChecks,
}: SecuritySettingsProps): React.JSX.Element {
  const twoFactorOn = !!twoFactor?.enabled;
  const hasPhrase = !!recovery?.enabled;

  let twoFactorDescription = "Ask for a code from an app like 2FAS, Aegis or Bitwarden after your password.";
  if (twoFactorOn) {
    twoFactorDescription = twoFactor?.enabledAt
      ? `Turned on ${formatDate(twoFactor.enabledAt)}.`
      : "Signing in with your password asks for a code from your app.";
  }

  let twoFactorControl: React.ReactNode = null;
  if (twoFactor !== null) {
    twoFactorControl = twoFactorOn ? (
      <Button variant="dangerGhost" onClick={onTurnOff}>
        Turn off
      </Button>
    ) : (
      <Button variant="secondary" onClick={onSetUp}>
        Set up
      </Button>
    );
  }

  return (
    <>
      <Group title="Signing in">
        <Row
          label="Password"
          description="Changing it signs out your other devices."
          control={
            <Button variant="secondary" onClick={onChangePassword}>
              Change
            </Button>
          }
        />
        <Row
          label={
            <span className="inline-flex items-center gap-2">
              Recovery phrase
              {hasPhrase && <OnBadge />}
            </span>
          }
          description={hasPhrase && recovery?.createdAt
            ? `Created ${formatDate(recovery.createdAt)}. With your email it resets your password, so keep it offline.`
            : "12 words that reset your password without losing your chats."}
          control={recovery === null ? null : (
            <Button variant="secondary" onClick={onCreateRecovery}>
              {hasPhrase ? "Replace" : "Create"}
            </Button>
          )}
        />
        <Row
          label={
            <span className="inline-flex items-center gap-2">
              Authenticator app
              {twoFactorOn && <OnBadge />}
            </span>
          }
          description={twoFactorDescription}
          control={twoFactorControl}
        />
        {twoFactorOn && (
          <Row
            label="Backup codes"
            description={`${twoFactor?.backupCodesLeft ?? 0} of 10 left. Each one signs you in once without your phone.`}
            control={
              <Button variant="secondary" onClick={onNewCodes}>
                New codes
              </Button>
            }
          />
        )}
        {passkeys}
      </Group>

      {devices}

      <DeleteChecksGroup checks={deleteChecks} twoFactorOn={twoFactorOn} onChange={onDeleteChecks} />
    </>
  );
}

export function RecoveryPhraseDialog({
  open,
  step,
  words,
  replacing,
  error,
  loading,
  onPassword,
  onClose,
}: {
  open: boolean;
  step: "password" | "phrase";
  words?: string[];
  replacing?: boolean;
  error?: string | null;
  loading?: boolean;
  onPassword: (password: string) => void;
  onClose: () => void;
}): React.JSX.Element {
  const formId = React.useId();
  const [password, setPassword] = React.useState("");
  const [saved, setSaved] = React.useState(false);

  React.useEffect(() => {
    if (!open) {
      setPassword("");
      setSaved(false);
    }
  }, [open]);

  if (step === "phrase") {
    return (
      <Dialog
        open={open}
        onClose={() => {
          if (saved) onClose();
        }}
        step={step}
        title="Save your recovery phrase"
        description="These 12 words reset your password without losing your chats. This is the only time you'll see them."
        footer={
          <Button onClick={onClose} disabled={!saved}>
            Done
          </Button>
        }
      >
        <RecoveryPhrase words={words ?? []} />
        <Checkbox
          id="recovery-saved"
          checked={saved}
          onChange={(e) => setSaved(e.target.checked)}
          className="mt-5"
        >
          <span className="text-fg">I&apos;ve saved my recovery phrase somewhere safe</span>
        </Checkbox>
      </Dialog>
    );
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      step={step}
      title={replacing ? "Replace your recovery phrase?" : "Create a recovery phrase"}
      description={replacing
        ? "Your current phrase stops working. Confirm your password to continue."
        : "Confirm your password to continue."}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={loading} disabled={!password}>
            Continue
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          onPassword(password);
        }}
      >
        <Field
          id="recovery-password"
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

type ChangePasswordValues = {
  current: string;
  password: string;
  confirm: string;
  code: string;
};
export type ChangePasswordStep = "password" | "code";
export type ChangePasswordErrors = Partial<Record<keyof ChangePasswordValues, string>>;
const EMPTY_PASSWORD_CHANGE: ChangePasswordValues = { current: "", password: "", confirm: "", code: "" };

export function ChangePasswordDialog({
  open,
  step,
  twoFactor,
  errors = {},
  loading,
  onSubmit,
  onBack,
  onClose,
}: {
  open: boolean;
  step: ChangePasswordStep;
  twoFactor?: boolean;
  errors?: ChangePasswordErrors;
  loading?: boolean;
  onSubmit: (values: ChangePasswordValues) => void;
  onBack: () => void;
  onClose: () => void;
}): React.JSX.Element {
  const formId = React.useId();
  const [values, setValues] = React.useState(EMPTY_PASSWORD_CHANGE);
  const update = (patch: Partial<ChangePasswordValues>) =>
    setValues((prev) => ({ ...prev, ...patch }));

  React.useEffect(() => {
    if (!open) setValues(EMPTY_PASSWORD_CHANGE);
  }, [open]);

  const { current, password, confirm, code } = values;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit(values);
  };

  if (step === "code") {
    return (
      <Dialog
        open={open}
        onClose={onClose}
        step={step}
        title="Enter your 2FA code"
        footer={
          <>
            <Button variant="secondary" onClick={onBack} disabled={loading}>
              Back
            </Button>
            <Button type="submit" form={formId} loading={loading} disabled={!code.trim()}>
              Change password
            </Button>
          </>
        }
      >
        <form id={formId} onSubmit={submit}>
          <SecondFactorField
            id={`${formId}-code`}
            label="Code"
            value={code}
            onChange={(next) => update({ code: next })}
            error={errors.code}
          />
        </form>
      </Dialog>
    );
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      step={step}
      title="Change your password"
      description="Your other devices get signed out. Your chats stay."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            loading={loading}
            disabled={!current || !password || !confirm}
          >
            {twoFactor ? "Continue" : "Change password"}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          update({ code: "" });
          submit(e);
        }}
      >
        <Field
          id={`${formId}-current`}
          label="Current password"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => update({ current: e.target.value })}
          error={errors.current}
          data-autofocus
        />
        <Field
          id={`${formId}-new`}
          label="New password"
          type="password"
          autoComplete="new-password"
          hint="At least 8 characters."
          value={password}
          onChange={(e) => update({ password: e.target.value })}
          error={errors.password}
        />
        <Field
          id={`${formId}-confirm`}
          label="Confirm new password"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => update({ confirm: e.target.value })}
          error={errors.confirm}
        />
      </form>
    </Dialog>
  );
}

function BackupCodes({ codes }: { codes: string[] }): React.JSX.Element {
  const text = codes.join("\n");

  const download = () => {
    const url = URL.createObjectURL(new Blob([`Karui backup codes\n\n${text}\n`], { type: "text/plain" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "karui-backup-codes.txt";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <ol className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-2xl border border-line bg-surface px-5 py-4 font-mono text-[14px] tracking-[0.02em]">
        {codes.map((code) => <li key={code}>{code}</li>)}
      </ol>
      <div className="mt-3 flex gap-2">
        <CopyButton text={text} className="flex-1" />
        <Button variant="secondary" onClick={download} className="flex-1">
          <Download />
          Download
        </Button>
      </div>
    </div>
  );
}

export type TwoFactorSetupStep = "password" | "scan" | "codes";

export function TwoFactorSetupDialog({
  open,
  step,
  uri,
  secret,
  backupCodes,
  error,
  loading,
  onPassword,
  onVerify,
  onClose,
}: {
  open: boolean;
  step: TwoFactorSetupStep;
  uri?: string;
  secret?: string;
  backupCodes?: string[];
  error?: string | null;
  loading?: boolean;
  onPassword: (password: string) => void;
  onVerify: (code: string) => void;
  onClose: () => void;
}): React.JSX.Element {
  const formId = React.useId();
  const [password, setPassword] = React.useState("");
  const [code, setCode] = React.useState("");
  const [saved, setSaved] = React.useState(false);

  React.useEffect(() => {
    if (!open) {
      setPassword("");
      setCode("");
      setSaved(false);
    }
  }, [open]);

  if (step === "codes") {
    return (
      <Dialog
        open={open}
        onClose={() => {
          if (saved) onClose();
        }}
        step={step}
        title="Save your backup codes"
        description="Each code signs you in once if you lose your phone. This is the only time you'll see them."
        footer={
          <Button onClick={onClose} disabled={!saved}>
            Done
          </Button>
        }
      >
        <BackupCodes codes={backupCodes ?? []} />
        <Checkbox
          id="backup-saved"
          checked={saved}
          onChange={(e) => setSaved(e.target.checked)}
          className="mt-5"
        >
          <span className="text-fg">I&apos;ve saved my backup codes</span>
        </Checkbox>
      </Dialog>
    );
  }

  const scan = step === "scan";
  return (
    <Dialog
      open={open}
      onClose={onClose}
      step={step}
      title="Set up two-factor"
      description={scan
        ? "Scan the code with your authenticator app, then enter the 6 digits it shows."
        : "Confirm your password to continue."}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            loading={loading}
            disabled={scan ? code.length !== 6 : !password}
          >
            {scan ? "Turn on" : "Continue"}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (scan) onVerify(code);
          else onPassword(password);
        }}
      >
        {scan ? (
          <>
            <div className="flex items-center gap-4">
              {uri && (
                <QrCode
                  value={uri}
                  label="QR code for your authenticator app"
                  className="size-40 shrink-0"
                />
              )}
              {secret && (
                <div className="min-w-0 text-[12.5px] leading-relaxed text-muted">
                  Can&apos;t scan it? Enter this key:
                  <p className="mt-1 mb-2.5 select-all font-mono text-[13px] text-fg">
                    {secret.match(/.{1,4}/g)?.join(" ")}
                  </p>
                  <CopyButton text={secret} />
                </div>
              )}
            </div>
            <Field
              id="setup-code"
              label="6-digit code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="000000"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              error={error}
              data-autofocus
            />
          </>
        ) : (
          <Field
            id="setup-password"
            label="Password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={error}
            data-autofocus
          />
        )}
      </form>
    </Dialog>
  );
}

const LINK_CLASS =
  "cursor-pointer text-[0.8125rem] text-muted underline-offset-4 hover:text-fg hover:underline disabled:cursor-default disabled:opacity-45";

/** Email recovery may turn two-factor off but cannot generate replacement backup codes. */
export function TwoFactorConfirmDialog({
  open,
  kind,
  error,
  loading,
  emailHint = "your email",
  emailSending,
  onSendEmailCode,
  onConfirm,
  onClose,
}: {
  open: boolean;
  kind: "off" | "codes";
  error?: string | null;
  loading?: boolean;
  emailHint?: string;
  emailSending?: boolean;
  onSendEmailCode: () => void;
  onConfirm: (code: string, fromEmail: boolean) => void;
  onClose: () => void;
}): React.JSX.Element {
  const formId = React.useId();
  const [fromEmail, setFromEmail] = React.useState(false);
  const [code, setCode] = React.useState("");

  React.useEffect(() => {
    if (!open) {
      setFromEmail(false);
      setCode("");
    }
  }, [open]);

  const off = kind === "off";

  return (
    <Dialog
      open={open}
      onClose={onClose}
      step={fromEmail ? "email" : "code"}
      title={off ? "Turn off two-factor?" : "Make new backup codes?"}
      description={off
        ? "Signing in will only ask for your password."
        : "Your current backup codes stop working."}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant={off ? "danger" : "primary"}
            loading={loading}
            disabled={!code.trim()}
          >
            {off ? "Turn off" : "Make new codes"}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          onConfirm(code, fromEmail);
        }}
      >
        {fromEmail ? (
          <Field
            key="email"
            id={`${formId}-email-code`}
            label="Code from email"
            labelAside={
              <button type="button" onClick={onSendEmailCode} disabled={emailSending} className={LINK_CLASS}>
                Send a new code
              </button>
            }
            hint={emailSending ? `Sending a code to ${emailHint}…` : `Sent to ${emailHint}.`}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="000000"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            error={error}
            data-autofocus
          />
        ) : (
          <SecondFactorField
            key="app"
            id={`${formId}-code`}
            labelAside={off && (
              <button
                type="button"
                onClick={() => {
                  setFromEmail(true);
                  setCode("");
                  onSendEmailCode();
                }}
                className={LINK_CLASS}
              >
                Email me a code instead
              </button>
            )}
            value={code}
            onChange={setCode}
            error={error}
          />
        )}
      </form>
    </Dialog>
  );
}

type BackupCodesDialogProps = { open: boolean; codes: string[]; onClose: () => void };

export function BackupCodesDialog({ open, codes, onClose }: BackupCodesDialogProps): React.JSX.Element {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Your new backup codes"
      description="Your old codes no longer work. This is the only time you'll see these."
      footer={<Button onClick={onClose}>Done</Button>}
    >
      <BackupCodes codes={codes} />
    </Dialog>
  );
}
