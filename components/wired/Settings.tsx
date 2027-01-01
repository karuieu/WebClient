"use client";

import { PLAN_PRICES, planOf } from "@/lib/account/plan";
import { MAX_UPGRADE_PATH } from "@/lib/account/afterLogin";
import * as React from "react";
import { PRICING_URL } from "@/app/siteUrl";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useSession } from "@/components/SessionProvider";
import { useToast } from "@/components/Toast";
import { apiJSON, NotConfirmedError } from "@/lib/core/api";
import { updateUser } from "@/lib/account/session";
import {
  changePassword,
  createRecoveryPhrase,
  deleteAllData,
  type DeleteChecks,
  disableTwoFactor,
  enableTwoFactor,
  getDeleteChecks,
  getRecoveryStatus,
  getTwoFactorStatus,
  maskEmail,
  NAME_MAX_CHARS,
  type RecoveryStatus,
  regenerateBackupCodes,
  requestAccountDeletion,
  sendTwoFactorEmailCode,
  setDeleteChecks,
  setupTwoFactor,
  type TwoFactorStatus,
  updateProfile,
} from "@/lib/account/auth";
import { type Device, getDevices, signOutDevice, signOutOtherDevices } from "@/lib/account/devices";
import { addPasskey, getPasskeys, type Passkey, passkeysSupported, removePasskey } from "@/lib/account/passkeys";
import { type BillingStatus, getBillingStatus, getModelRates, type ModelRate } from "@/lib/account/billing";
import { modelName } from "@/lib/models/modelName";
import { getChats } from "@/lib/chat/chat";
import { chatExport, startChatExport } from "@/lib/chat/exportChats";
import { chatImport, startChatImport } from "@/lib/chat/importChats";
import { type ChatTitleMode, getChatTitleMode, setChatTitleMode } from "@/lib/chat/chatTitle";
import { getArtifactsEnabled, setArtifactsEnabled } from "@/lib/artifacts/artifacts";
import { getTabNamesEnabled, setTabNamesEnabled } from "@/lib/ui/tabTitle";
import {
  getProviderSettings,
  HELPER_PROVIDER,
  PROVIDERS,
  type ProviderSettings,
  setProviderSettings,
} from "@/lib/models/providers";
import { HELPER_MODEL, modelFacts, TIER_NAMES } from "@/lib/models/catalog";
import {
  countPendingMemoryFlags,
  getMemorySettings,
  isMemoryRefreshRunning,
  type MemorySettings as MemoryPrefsState,
  onMemoryRefreshRunning,
  refreshMemory,
  setMemorySettings,
} from "@/lib/chat/memory";
import { getPagesAskFirst, setPagesAskFirst } from "@/lib/chat/pageReading";
import { chatsChanged, memoryChanged } from "@/lib/core/events";
import {
  closedSettingsHref,
  isSettingsTab,
  setSettingsUrl,
  SETTINGS_PARAM,
  settingsHref,
} from "@/lib/ui/settingsOverlay";
import { Group } from "@/components/app/settings/Layout";
import { SettingsDialog, type SettingsTab } from "@/components/app/settings/SettingsDialog";
import { SharedLinks } from "@/components/app/share/SharedLinks";
import { toLink, useSharedLinks } from "@/components/wired/useSharedLinks";
import { workspaceHref } from "@/components/wired/Workspace";
import { GeneralSettings } from "@/components/app/settings/General";
import { type RateRow, type RatesState, UsageSettings } from "@/components/app/settings/Usage";
import { MemorySettings } from "@/components/app/settings/Memory";
import { ProvidersSettings } from "@/components/app/settings/Providers";
import { BillingSettings } from "@/components/app/settings/Billing";
import { DataSettings } from "@/components/app/settings/Data";
import { DangerSettings, type Deletion } from "@/components/app/settings/Danger";
import { deviceName, DevicesGroup, SignOutDeviceDialog } from "@/components/app/settings/Devices";
import { AddPasskeyDialog, PasskeyRows, RemovePasskeyDialog, WithoutPrfDialog } from "@/components/app/settings/Passkeys";
import {
  BackupCodesDialog,
  ChangePasswordDialog,
  type ChangePasswordErrors,
  type ChangePasswordStep,
  RecoveryPhraseDialog,
  SecuritySettings,
  TwoFactorConfirmDialog,
  TwoFactorSetupDialog,
  type TwoFactorSetupStep,
} from "@/components/app/settings/Security";

const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION || undefined;
const COMMIT = process.env.NEXT_PUBLIC_COMMIT;
const BUILD_COMMIT = COMMIT
  ? { hash: COMMIT.slice(0, 7), url: `https://github.com/karuieu/WebClient/commit/${COMMIT}` }
  : undefined;

function GeneralSection({ onOpenInstructions }: { onOpenInstructions: () => void }) {
  const { user, refreshUser } = useSession();
  const { showSuccess, showError } = useToast();
  const [titleMode, setTitleMode] = React.useState<ChatTitleMode>("ai");
  const [artifacts, setArtifacts] = React.useState(true);
  const [openPages, setOpenPages] = React.useState(true);
  const [tabNames, setTabNames] = React.useState(false);
  const [busy, setBusy] = React.useState<"profile" | null>(null);

  React.useEffect(() => {
    setTitleMode(getChatTitleMode());
    setArtifacts(getArtifactsEnabled());
    setOpenPages(!getPagesAskFirst());
    setTabNames(getTabNamesEnabled());
  }, []);

  return (
    <GeneralSettings
      displayName={user?.display_name ?? ""}
      fullName={user?.full_name ?? ""}
      nameMax={NAME_MAX_CHARS}
      savingProfile={busy === "profile"}
      onSaveProfile={async (displayName, fullName) => {
        setBusy("profile");
        try {
          updateUser(await updateProfile(displayName, fullName));
          await refreshUser().catch(() => {});
          showSuccess("Profile updated");
        } catch {
          showError("Failed to update profile");
        } finally {
          setBusy(null);
        }
      }}
      onOpenInstructions={onOpenInstructions}
      titleMode={titleMode}
      onTitleMode={(mode) => {
        setTitleMode(mode);
        setChatTitleMode(mode);
      }}
      artifacts={artifacts}
      onArtifacts={(enabled) => {
        setArtifacts(enabled);
        setArtifactsEnabled(enabled);
      }}
      openPages={openPages}
      onOpenPages={(enabled) => {
        setOpenPages(enabled);
        setPagesAskFirst(!enabled);
      }}
      tabNames={tabNames}
      onTabNames={(enabled) => {
        setTabNames(enabled);
        setTabNamesEnabled(enabled);
      }}
      version={APP_VERSION}
      commit={BUILD_COMMIT}
    />
  );
}

const CREDIT_AMOUNTS = [5, 10, 25, 50] as const;

function rateRow({ model, provider, helper, rates }: ModelRate): RateRow {
  const tier = modelFacts(model)?.tier;
  let role: string | undefined;
  if (helper) {
    role = "Memory and summaries";
  } else if (tier && tier !== "more") {
    role = TIER_NAMES[tier];
  }
  return {
    key: `${helper ? "helper" : "chat"}:${model}:${provider}`,
    name: modelName(model, provider),
    meta: [role, PROVIDERS[provider].name].filter(Boolean).join(" · "),
    input: rates.input,
    cachedInput: rates.cached_input,
    output: rates.output,
  };
}

function UsageSection({ onUpgrade }: { onUpgrade: () => void }) {
  const { showSuccess, showError } = useToast();
  const pathname = usePathname();
  const params = useSearchParams();
  const [billing, setBilling] = React.useState<BillingStatus | null>();
  const [rates, setRates] = React.useState<RatesState>({ state: "loading" });
  const [buying, setBuying] = React.useState(false);

  React.useEffect(() => {
    if (params.get("credits") !== "paid") return;
    showSuccess("Payment received. Your credits appear as soon as Polar confirms it.");
    const rest = new URLSearchParams(params.toString());
    rest.delete("credits");
    setSettingsUrl(`${pathname}?${rest.toString()}`, "replace");
  }, [params, pathname, showSuccess]);

  const buyCredits = async (amountUSD: number) => {
    setBuying(true);
    try {
      const { checkout_url } = await apiJSON<{ checkout_url?: string }>("/api/billing/credits/checkout", {
        method: "POST",
        body: JSON.stringify({ amount_usd: amountUSD, start_now: true }),
      });
      if (!checkout_url) throw new Error("Couldn't open the payment page. Please try again.");
      window.location.href = checkout_url;
    } catch (error) {
      showError(error instanceof Error ? error.message : "Couldn't open the payment page. Please try again.");
      setBuying(false);
    }
  };

  React.useEffect(() => {
    const request = new AbortController();
    void getBillingStatus(request.signal).then(
      (status) => {
        if (!request.signal.aborted) setBilling(status);
      },
      () => {
        if (!request.signal.aborted) setBilling(null);
      },
    );
    void getModelRates(request.signal).then(
      (list) => {
        if (!request.signal.aborted) setRates({ state: "ready", rows: list.map(rateRow) });
      },
      () => {
        if (!request.signal.aborted) setRates({ state: "error" });
      },
    );
    return () => request.abort();
  }, []);

  if (!billing?.limit_usd_nanos) {
    return (
      <p className="text-[14px] text-muted" role="status">
        {billing === undefined ? "Loading usage…" : "Usage is temporarily unavailable."}
      </p>
    );
  }

  const plan = planOf(billing.tier);
  return (
    <UsageSettings
      plan={plan}
      window={{
        label: plan === "free" ? "24-hour window" : "Current billing period",
        used: billing.used_usd_nanos,
        limit: billing.limit_usd_nanos,
        resetAt: billing.window_reset_at,
      }}
      renewalPending={billing.renewal_pending}
      onUpgrade={onUpgrade}
      maxHref={MAX_UPGRADE_PATH}
      credits={billing.credits_usd_nanos}
      creditAmounts={CREDIT_AMOUNTS}
      creditRange={{ min: billing.credit_min_usd, max: billing.credit_max_usd }}
      creditFee={{ percent: billing.credit_fee_percent, minCents: billing.credit_min_fee_cents }}
      onBuyCredits={buyCredits}
      buyingCredits={buying}
      rates={rates}
    />
  );
}

function MemorySection({ onOpenFiles }: { onOpenFiles: () => void }) {
  const { showSuccess, showError } = useToast();
  const [prefs, setPrefs] = React.useState<MemoryPrefsState>(() => getMemorySettings());
  const [pending, setPending] = React.useState<number | undefined>(undefined);
  const running = React.useSyncExternalStore(onMemoryRefreshRunning, isMemoryRefreshRunning, () => false);
  const [progress, setProgress] = React.useState({ batch: 0, total: 0 });

  const loadPending = React.useCallback(
    () =>
      countPendingMemoryFlags()
        .then(setPending)
        .catch(() => setPending(undefined)),
    [],
  );

  React.useEffect(() => {
    loadPending();
  }, [loadPending, running]);

  React.useEffect(() => memoryChanged.listen(loadPending), [loadPending]);

  return (
    <MemorySettings
      prefs={prefs}
      onPrefs={(patch) => {
        setPrefs(setMemorySettings(patch));
      }}
      onOpenFiles={onOpenFiles}
      pending={pending}
      refreshing={running ? progress : null}
      onRefresh={async () => {
        if (isMemoryRefreshRunning()) return;
        try {
          const result = await refreshMemory(({ batch, totalBatches }) =>
            setProgress({ batch, total: totalBatches })
          );
          showSuccess(result ? "Memory updated" : "Nothing new to remember");
        } catch (error) {
          showError(error instanceof Error ? error.message : "Memory refresh failed");
        } finally {
          setProgress({ batch: 0, total: 0 });
        }
      }}
    />
  );
}

const HELPER = {
  name: PROVIDERS[HELPER_PROVIDER].name,
  model: HELPER_MODEL.name,
  links: PROVIDERS[HELPER_PROVIDER].links,
};

function ProvidersSection() {
  const [settings, setSettings] = React.useState<ProviderSettings>(() => getProviderSettings());

  return (
    <ProvidersSettings
      helper={HELPER}
      autoSearch={settings.autoWebSearch}
      onAutoSearch={(enabled) => setSettings(setProviderSettings({ autoWebSearch: enabled }))}
    />
  );
}

function DataSection() {
  const exporting = React.useSyncExternalStore(chatExport.subscribe, chatExport.state, chatExport.state);
  const importing = React.useSyncExternalStore(chatImport.subscribe, chatImport.state, chatImport.state);
  return (
    <DataSettings
      exporting={exporting}
      onExport={() => void startChatExport()}
      onStopExport={chatExport.stop}
      importing={importing}
      onImport={(files) => void startChatImport(files)}
      onStopImport={chatImport.stop}
    />
  );
}

function SharedLinksSection() {
  const { shares, failed, actions } = useSharedLinks(true);
  const [titles, setTitles] = React.useState<ReadonlyMap<string, string>>(new Map());
  React.useEffect(() => {
    getChats().then((chats) => setTitles(new Map(chats.map(({ id, title }) => [id, title]))), () => {});
  }, []);
  let placeholder: string | null = null;
  if (failed) placeholder = "Shared links are temporarily unavailable.";
  else if (!shares) placeholder = "Loading shared links…";
  else if (shares.length === 0) placeholder = "No shared links. Make one from the menu of a chat.";
  return (
    <Group title="Shared links">
      {placeholder
        ? <p role={shares || failed ? undefined : "status"} className="px-4 py-3.5 text-[13.5px] text-muted">{placeholder}</p>
        : (
          <SharedLinks
            links={(shares ?? []).map((share) => toLink(share, titles.get(share.chatId) || "Chat"))}
            {...actions}
          />
        )}
    </Group>
  );
}

type Subscription = { tier: string; started_at?: string; expires_at?: string };

function BillingSection() {
  const { user, refreshUser } = useSession();
  const { showSuccess, showError } = useToast();
  const [subscription, setSubscription] = React.useState<Subscription | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState<"portal" | "cancel" | "reactivate" | null>(null);
  const plan = planOf(user?.tier);
  const paid = plan !== "free";

  React.useEffect(() => {
    apiJSON<Subscription>("/api/billing/subscription")
      .then(setSubscription)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const change = async (kind: "cancel" | "reactivate") => {
    setBusy(kind);
    try {
      await apiJSON<void>(`/api/billing/${kind}`, { method: "POST" });
      showSuccess(
        kind === "cancel"
          ? "Plan cancelled. You keep it until the end of this billing period."
          : "Welcome back. Your plan will renew as usual.",
      );
      await refreshUser().catch(() => {});
    } catch (error) {
      showError(error instanceof Error ? error.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <BillingSettings
      plan={plan}
      price={`${PLAN_PRICES[plan]} / month`}
      maxHref={MAX_UPGRADE_PATH}
      startedAt={paid ? subscription?.started_at : null}
      renewsAt={paid ? subscription?.expires_at : null}
      cancelAtPeriodEnd={user?.cancel_at_period_end ?? false}
      loading={loading}
      openingPortal={busy === "portal"}
      cancelling={busy === "cancel"}
      reactivating={busy === "reactivate"}
      onOpenPortal={async () => {
        setBusy("portal");
        // Open the tab synchronously so popup blockers treat it as user-initiated.
        const tab = window.open("about:blank", "_blank");
        try {
          const { portal_url } = await apiJSON<{ portal_url?: string }>("/api/billing/portal");
          if (!portal_url) throw new Error("Failed to open the billing portal");
          if (tab) {
            tab.opener = null;
            tab.location.href = portal_url;
          } else window.location.href = portal_url;
        } catch (error) {
          tab?.close();
          const msg = error instanceof Error ? error.message : "";
          showError(
            msg === "no billing account yet"
              ? "Nothing here yet. Invoices appear after your first payment."
              : msg || "Failed to open the billing portal",
          );
        } finally {
          setBusy(null);
        }
      }}
      onCancel={() => change("cancel")}
      onReactivate={() => change("reactivate")}
    />
  );
}

const errorText = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

type TwoFactorSetupState = {
  step: TwoFactorSetupStep;
  secret?: string;
  uri?: string;
  codes?: string[];
};

type WithoutPrfQuestion = { provider?: string; answer: (accepted: boolean) => void };

function PasskeysSection() {
  const { showSuccess, showError, showInfo } = useToast();
  const [passkeys, setPasskeys] = React.useState<Passkey[] | null>(null);
  const [adding, setAdding] = React.useState<{ twoFactor: boolean } | null>(null);
  const [withoutPrf, setWithoutPrf] = React.useState<WithoutPrfQuestion | null>(null);
  const [removing, setRemoving] = React.useState<Passkey | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(
    () => getPasskeys().then(setPasskeys, (e) => showError(errorText(e, "Couldn't load your passkeys"))),
    [showError],
  );
  React.useEffect(() => void load(), [load]);

  const askWithoutPrf = (provider?: string) =>
    new Promise<boolean>((answer) => setWithoutPrf({ provider, answer }));

  return (
    <>
      <PasskeyRows
        passkeys={passkeys}
        supported={passkeysSupported()}
        onAdd={async () => {
          setError(null);
          const status = await getTwoFactorStatus().catch(() => null);
          if (!status) return showError("Couldn't check two-factor. Please try again.");
          setAdding({ twoFactor: status.enabled });
        }}
        onRemove={setRemoving}
      />
      <AddPasskeyDialog
        open={adding !== null && withoutPrf === null}
        twoFactor={!!adding?.twoFactor}
        error={error}
        loading={busy}
        onSubmit={async (password, code) => {
          setBusy(true);
          setError(null);
          try {
            const added = await addPasskey(password, askWithoutPrf, code);
            setAdding(null);
            if (added) showSuccess("Passkey added.");
            else showInfo("Not added. Delete the passkey from your password manager too.");
            await load();
          } catch (e) {
            setError(errorText(e, "Couldn't add the passkey"));
          } finally {
            setBusy(false);
          }
        }}
        onClose={() => setAdding(null)}
      />
      <WithoutPrfDialog
        open={withoutPrf !== null}
        provider={withoutPrf?.provider}
        onAnswer={(accepted) => {
          withoutPrf?.answer(accepted);
          setWithoutPrf(null);
        }}
      />
      <RemovePasskeyDialog
        passkey={removing}
        loading={busy}
        onConfirm={async () => {
          if (!removing) return;
          setBusy(true);
          try {
            await removePasskey(removing);
            setRemoving(null);
            showSuccess("Passkey removed.");
          } catch (e) {
            showError(errorText(e, "Couldn't remove the passkey"));
          } finally {
            setBusy(false);
            await load();
          }
        }}
        onClose={() => setRemoving(null)}
      />
    </>
  );
}

function DevicesSection() {
  const { showSuccess, showError } = useToast();
  const [devices, setDevices] = React.useState<Device[] | null>(null);
  const [target, setTarget] = React.useState<Device | "others" | null>(null);
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(
    () => getDevices().then(setDevices, () => showError("Couldn't load your devices")),
    [showError],
  );
  React.useEffect(() => void load(), [load]);

  const signOut = async () => {
    if (!target) return;
    setBusy(true);
    try {
      if (target === "others") await signOutOtherDevices();
      else await signOutDevice(target.id);
      showSuccess(target === "others" ? "Signed out everywhere else." : `Signed out ${deviceName(target)}.`);
      setTarget(null);
      await load();
    } catch (e) {
      showError(errorText(e, "Couldn't sign out"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <DevicesGroup devices={devices} onSignOut={setTarget} onSignOutOthers={() => setTarget("others")} />
      <SignOutDeviceDialog target={target} loading={busy} onConfirm={signOut} onClose={() => setTarget(null)} />
    </>
  );
}

function SecuritySection() {
  const { showSuccess, showError } = useToast();
  const { user } = useSession();
  const [passwordChange, setPasswordChange] = React.useState<
    { step: ChangePasswordStep; errors?: ChangePasswordErrors } | null
  >(null);
  const [emailSending, setEmailSending] = React.useState(false);
  const [status, setStatus] = React.useState<TwoFactorStatus | null>(null);
  const [setup, setSetup] = React.useState<TwoFactorSetupState | null>(null);
  const [confirm, setConfirm] = React.useState<"off" | "codes" | null>(null);
  const [newCodes, setNewCodes] = React.useState<string[] | null>(null);
  const [recovery, setRecovery] = React.useState<RecoveryStatus | null>(null);
  const [phrase, setPhrase] = React.useState<{ words?: string[]; replacing: boolean } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [checks, setChecks] = React.useState<DeleteChecks | null>(null);

  const load = React.useCallback(() => {
    // Turning two-factor off moves code checks to the password on the server, so these reload with it.
    getDeleteChecks()
      .then(setChecks)
      .catch(() => setChecks(null));
    getTwoFactorStatus()
      .then(setStatus)
      .catch(() => setStatus({ available: false, enabled: false, backup_codes_left: 0 }));
    getRecoveryStatus()
      .then(setRecovery)
      .catch(() => setRecovery(null));
  }, []);
  React.useEffect(() => load(), [load]);

  const run = async (fn: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorText(e, fallback));
    } finally {
      setBusy(false);
    }
  };

  const twoFactor = status
    ? {
      enabled: status.enabled,
      enabledAt: status.enabled_at,
      backupCodesLeft: status.backup_codes_left,
    }
    : null;
  const recoveryView = recovery ? { enabled: recovery.enabled, createdAt: recovery.created_at } : null;

  return (
    <>
      <SecuritySettings
        twoFactor={twoFactor}
        passkeys={<PasskeysSection />}
        devices={<DevicesSection />}
        onSetUp={() => {
          setError(null);
          setSetup({ step: "password" });
        }}
        onTurnOff={() => {
          setError(null);
          setConfirm("off");
        }}
        onNewCodes={() => {
          setError(null);
          setConfirm("codes");
        }}
        recovery={recoveryView}
        deleteChecks={checks}
        onDeleteChecks={async (next) => {
          try {
            await setDeleteChecks(next);
            setChecks(next);
          } catch (e) {
            showError(errorText(e, "Couldn't save this setting"));
          }
        }}
        onCreateRecovery={() => {
          setError(null);
          setPhrase({ replacing: !!recovery?.enabled });
        }}
        onChangePassword={async () => {
          const current = await getTwoFactorStatus().catch(() => null);
          if (!current) return showError("Couldn't check two-factor. Please try again.");
          setStatus(current);
          setPasswordChange({ step: "password" });
        }}
      />
      <ChangePasswordDialog
        open={passwordChange !== null}
        step={passwordChange?.step ?? "password"}
        twoFactor={!!status?.enabled}
        errors={passwordChange?.errors}
        loading={busy}
        onSubmit={async (v) => {
          const fail = (errors: ChangePasswordErrors) =>
            setPasswordChange({ step: errors.code ? "code" : "password", errors });
          if (v.password.length < 8) return fail({ password: "Password must be at least 8 characters" });
          if (v.password !== v.confirm) return fail({ confirm: "Passwords do not match" });
          if (status?.enabled && passwordChange?.step === "password") return setPasswordChange({ step: "code" });
          setBusy(true);
          let result: Awaited<ReturnType<typeof changePassword>>;
          try {
            result = await changePassword(v.current, v.password, status?.enabled ? v.code : undefined);
          } catch (e) {
            result = { error: errorText(e, "Couldn't change the password") };
          }
          setBusy(false);
          if (!result.error) {
            setPasswordChange(null);
            showSuccess("Password changed.");
          } else if (result.field) fail({ [result.field]: result.error });
          else showError(result.error);
        }}
        onBack={() => setPasswordChange({ step: "password" })}
        onClose={() => setPasswordChange(null)}
      />
      <RecoveryPhraseDialog
        open={phrase !== null}
        step={phrase?.words ? "phrase" : "password"}
        words={phrase?.words}
        replacing={phrase?.replacing}
        error={error}
        loading={busy}
        onPassword={(password) =>
          run(async () => {
            const replacing = !!phrase?.replacing;
            // Shown even if the dialog was closed meanwhile: the server already took the new phrase.
            setPhrase({ replacing, words: await createRecoveryPhrase(password, replacing) });
            load();
          }, "Couldn't make a recovery phrase")}
        onClose={() => {
          if (phrase?.words) showSuccess("Recovery phrase saved.");
          setPhrase(null);
          setError(null);
        }}
      />
      <TwoFactorSetupDialog
        open={setup !== null}
        step={setup?.step ?? "password"}
        uri={setup?.uri}
        secret={setup?.secret}
        backupCodes={setup?.codes}
        error={error}
        loading={busy}
        onPassword={(password) =>
          run(async () => {
            const { secret, uri } = await setupTwoFactor(password);
            setSetup({ step: "scan", secret, uri });
          }, "Couldn't start two-factor setup")}
        onVerify={(code) =>
          run(async () => {
            const codes = await enableTwoFactor(code);
            setSetup({ step: "codes", codes });
            load();
          }, "Couldn't turn on two-factor")}
        onClose={() => {
          if (setup?.step === "codes") showSuccess("Two-factor is on.");
          setSetup(null);
          setError(null);
        }}
      />
      <TwoFactorConfirmDialog
        open={confirm !== null}
        kind={confirm ?? "off"}
        error={error}
        loading={busy}
        emailHint={user?.email ? maskEmail(user.email) : undefined}
        emailSending={emailSending}
        onSendEmailCode={async () => {
          setEmailSending(true);
          setError(null);
          try {
            await sendTwoFactorEmailCode();
          } catch (e) {
            setError(errorText(e, "Couldn't send the code"));
          } finally {
            setEmailSending(false);
          }
        }}
        onConfirm={(code, fromEmail) =>
          run(async () => {
            if (confirm === "off") {
              await disableTwoFactor(code, fromEmail);
              showSuccess("Two-factor is off.");
            } else {
              setNewCodes(await regenerateBackupCodes(code));
            }
            setConfirm(null);
            load();
          }, "Couldn't confirm it's you")}
        onClose={() => {
          setConfirm(null);
          setError(null);
        }}
      />
      <BackupCodesDialog open={newCodes !== null} codes={newCodes ?? []} onClose={() => setNewCodes(null)} />
    </>
  );
}

function DangerSection() {
  const router = useRouter();
  const { showSuccess, showError } = useToast();
  const [asking, setAsking] = React.useState<Deletion | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [requested, setRequested] = React.useState(false);

  const run = async (action: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      if (e instanceof NotConfirmedError) showError(e.message);
      else setError(errorText(e, fallback));
    } finally {
      setBusy(false);
    }
  };

  return (
    <DangerSettings
      asking={asking}
      onAsk={(deletion) => {
        setError(null);
        setAsking(deletion);
      }}
      error={error}
      loading={busy}
      onDeleteData={(password) =>
        run(async () => {
          await deleteAllData(password);
          chatsChanged.emit();
          showSuccess("All data deleted. Your account is still active.");
          router.replace("/new");
        }, "Failed to delete data")}
      accountRequested={requested}
      onRequestAccountDeletion={(password) =>
        run(async () => {
          await requestAccountDeletion(password);
          setRequested(true);
        }, "Failed to send the confirmation email")}
    />
  );
}

export function SettingsOverlay(): React.JSX.Element {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const requested = params.get(SETTINGS_PARAM);
  const open = isSettingsTab(requested);
  const [tab, setTab] = React.useState<SettingsTab>(open ? requested : "general");

  React.useEffect(() => {
    if (isSettingsTab(requested)) setTab(requested);
  }, [requested]);

  const close = () => setSettingsUrl(closedSettingsHref(pathname, params), "replace");
  const upgrade = () => window.location.assign(PRICING_URL);

  const showTab = (t: SettingsTab) => {
    setTab(t);
    setSettingsUrl(settingsHref(pathname, t, params), "replace");
  };

  return (
    <SettingsDialog
      open={open}
      tab={tab}
      onTab={showTab}
      onClose={close}
      sections={{
        general: <GeneralSection onOpenInstructions={() => router.push(workspaceHref("instructions"))} />,
        usage: <UsageSection onUpgrade={upgrade} />,
        memory: <MemorySection onOpenFiles={() => router.push(workspaceHref("memory"))} />,
        providers: <ProvidersSection />,
        billing: <BillingSection />,
        security: <SecuritySection />,
        data: (
          <>
            <DataSection />
            <SharedLinksSection />
          </>
        ),
        danger: <DangerSection />,
      }}
    />
  );
}
