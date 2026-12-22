"use client";

import * as React from "react";
import { motion, useAnimate, useReducedMotion } from "motion/react";
import { LANDING_URL } from "@/app/siteUrl";
import { Button, ButtonLink } from "@/components/kit/Button";
import { Dialog } from "@/components/kit/Dialog";
import { Checkbox, Field } from "@/components/kit/Field";
import { Segmented } from "@/components/kit/Segmented";
import { ArrowUpRight } from "@/components/kit/icons";
import { Group, Row } from "@/components/app/settings/Layout";

type UsageWindow = {
  label: string;
  used: number;
  limit: number;
  resetAt?: string | null;
};

type Plan = "free" | "pro" | "max";

const PLAN_NAMES: Record<Plan, string> = { free: "Free", pro: "Pro", max: "Max" };

export type RateRow = {
  key: string;
  name: string;
  meta: string;
  input: number;
  cachedInput: number;
  output: number;
};

export type RatesState = { state: "loading" } | { state: "error" } | { state: "ready"; rows: RateRow[] };

type CreditRange = { min: number; max: number };

type CreditFee = { percent: number; minCents: number };

function creditFeeCents(amountUSD: number, fee: CreditFee): number {
  return Math.max(Math.floor((amountUSD * 100 * fee.percent) / 100), fee.minCents);
}

type UsageSettingsProps = {
  plan: Plan;
  window: UsageWindow;
  renewalPending?: boolean;
  onUpgrade?: () => void;
  maxHref?: string;
  credits: number;
  creditAmounts: readonly number[];
  creditRange: CreditRange;
  creditFee: CreditFee;
  onBuyCredits: (amountUSD: number) => void;
  buyingCredits?: boolean;
  rates: RatesState;
};

function countdown(to: string, now: number) {
  const diff = Math.max(0, new Date(to).getTime() - now);
  const days = Math.floor(diff / 86_400_000);
  const hours = Math.floor((diff % 86_400_000) / 3_600_000);
  const minutes = Math.floor((diff % 3_600_000) / 60_000);
  const seconds = Math.floor((diff % 60_000) / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${pad(minutes)}m`;
  return `${pad(minutes)}m ${pad(seconds)}s`;
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

const exactUSD = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 9,
});

const NANOS_PER_CENT = 10_000_000;

export function formatUSD(nanos: number): string {
  return usd.format(nanos / 1_000_000_000);
}

/** Rounded down to the cent, so a balance never reads as more than it is. */
export function formatBalance(nanos: number): string {
  return formatUSD(Math.floor(nanos / NANOS_PER_CENT) * NANOS_PER_CENT);
}

const perMillion = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 3,
});

function formatRate(nanosPerToken: number): string {
  return perMillion.format(nanosPerToken / 1000);
}

function UsageCard({
  plan,
  window: usageWindow,
  renewalPending,
  maxHref,
}: Pick<UsageSettingsProps, "plan" | "window" | "renewalPending" | "maxHref">) {
  const reduce = useReducedMotion();
  const [now, setNow] = React.useState<number | null>(null);

  const percent = usageWindow.limit > 0
    ? Math.min(100, Math.round((usageWindow.used / usageWindow.limit) * 100))
    : 0;
  const high = percent >= 80;
  const spent = formatUSD(usageWindow.used);
  const limit = formatUSD(usageWindow.limit);
  const offerMax = plan === "pro" && maxHref && usageWindow.used >= usageWindow.limit;

  React.useEffect(() => {
    if (!usageWindow.resetAt) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [usageWindow.resetAt]);

  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-elevated">
      <div className="p-6">
        <div className="flex items-baseline justify-between gap-4">
          <p className="text-label text-muted">{usageWindow.label}</p>
          <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-muted">{PLAN_NAMES[plan]}</p>
        </div>
        <p className="mt-5 flex items-baseline gap-2">
          <span className="text-[2.75rem] font-medium leading-none tracking-[-0.04em] tabular-nums">
            {percent}%
          </span>
          <span className="text-[14px] text-muted">used</span>
        </p>
        <div
          role="meter"
          aria-label={`USD used, ${usageWindow.label.toLowerCase()}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={`${spent} of ${limit} USD`}
          className="mt-5 h-2 overflow-hidden rounded-full bg-surface-2"
        >
          <motion.div
            initial={reduce ? false : { width: 0 }}
            animate={{ width: `${percent}%` }}
            transition={{ type: "spring", bounce: 0, duration: 0.9 }}
            className={high ? "h-full rounded-full bg-fg" : "h-full rounded-full bg-fg/45"}
          />
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 font-mono text-[12px] text-muted tabular-nums">
          <span>
            {spent} / {limit} USD
          </span>
          {usageWindow.resetAt && now !== null && (
            <span>Resets in {countdown(usageWindow.resetAt, now)}</span>
          )}
        </div>
        {renewalPending && (
          <p role="status" className="mt-3 text-[13px] text-muted">
            Your allowance resets when your subscription renews.
          </p>
        )}
      </div>
      {offerMax && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t border-line bg-surface px-6 py-4">
          <div className="min-w-0">
            <p className="text-[14.5px] font-medium tracking-[-0.01em]">You&apos;ve used all of Pro</p>
            <p className="mt-0.5 text-[13px] text-muted">
              Max raises your allowance right away, for the rest of this period too.
            </p>
          </div>
          <ButtonLink href={maxHref} arrow>
            See Max
          </ButtonLink>
        </div>
      )}
    </section>
  );
}

function BuyCreditsDialog({
  open,
  onClose,
  amounts,
  range,
  fee,
  onBuy,
  buying,
}: {
  open: boolean;
  onClose: () => void;
  amounts: readonly number[];
  range: CreditRange;
  fee: CreditFee;
  onBuy: (amountUSD: number) => void;
  buying?: boolean;
}): React.JSX.Element {
  const [input, setInput] = React.useState(String(amounts[1] ?? amounts[0]));
  const [consent, setConsent] = React.useState(false);
  const [consentMissing, setConsentMissing] = React.useState(false);
  const [consentRow, animate] = useAnimate();
  const reduce = useReducedMotion();
  const amount = Number(input);
  const valid = input !== "" && amount >= range.min && amount <= range.max;
  const amountError = input !== "" && !valid
    ? `Enter a whole amount from $${range.min} to $${range.max}.`
    : null;
  const feeCents = valid ? creditFeeCents(amount, fee) : 0;
  const total = usd.format(amount + feeCents / 100);

  const pointAtConsent = () => {
    if (consent || !valid) return;
    setConsentMissing(true);
    if (!reduce) void animate(consentRow.current, { x: [0, -6, 6, -4, 4, 0] }, { duration: 0.4 });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Buy credits"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <span onClick={pointAtConsent} className="select-none">
            <Button loading={buying} disabled={!valid || !consent} onClick={() => onBuy(amount)}>
              {valid ? `Pay ${total}` : "Pay"}
            </Button>
          </span>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-3">
          <Field
            id="credit-amount"
            label="Amount in USD"
            inputMode="numeric"
            autoComplete="off"
            data-autofocus
            value={input}
            onChange={(e) => setInput(e.target.value.replace(/\D/g, ""))}
            hint={valid
              ? `${usd.format(amount)} of credits + ${usd.format(feeCents / 100)} fee. VAT is added at checkout.`
              : `$${range.min} to $${range.max}`}
            error={amountError}
          />
          <Segmented
            id="credit-presets"
            label="Preset amounts"
            options={amounts.map((a) => ({ value: String(a), label: `$${a}` }))}
            value={input}
            onChange={setInput}
            className="w-full"
          />
        </div>
        <div ref={consentRow}>
          <Checkbox
            id="credit-consent"
            checked={consent}
            aria-invalid={consentMissing || undefined}
            onChange={(e) => {
              setConsent(e.target.checked);
              setConsentMissing(false);
            }}
          >
            Add the credits right away. If I withdraw within 14 days, I get back only the credits I
            haven&apos;t used, and once all are used I can&apos;t withdraw.{" "}
            <a
              href={`${LANDING_URL}/terms`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-fg underline underline-offset-4"
            >
              Terms
            </a>
          </Checkbox>
        </div>
      </div>
    </Dialog>
  );
}

function ratesPlaceholder(rates: RatesState): string {
  if (rates.state === "loading") return "Loading rates…";
  if (rates.state === "error") return "Rates are unavailable right now.";
  return "No models available.";
}

function RatesTable({ rates }: { rates: RatesState }) {
  if (rates.state !== "ready" || rates.rows.length === 0) {
    return (
      <p role="status" className="px-4 py-3.5 text-[13.5px] text-muted">
        {ratesPlaceholder(rates)}
      </p>
    );
  }
  return (
    <table className="w-full text-left">
      <thead>
        <tr className="border-b border-line font-mono text-[11px] uppercase tracking-[0.06em] text-muted">
          <th scope="col" className="py-2.5 pl-4 font-normal">
            Model
          </th>
          {["Input", "Cached", "Output"].map((h) => (
            <th
              key={h}
              scope="col"
              className="w-[4.25rem] py-2.5 text-right font-normal last:w-[5.25rem] last:pr-4"
            >
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-line">
        {rates.rows.map((r) => (
          <tr key={r.key}>
            <th scope="row" className="py-3 pl-4 pr-2 text-left font-normal">
              <span className="block text-[14.5px] font-medium tracking-[-0.01em]">{r.name}</span>
              <span className="mt-0.5 block text-[13px] text-muted">{r.meta}</span>
            </th>
            {[r.input, r.cachedInput, r.output].map((v, i) => (
              <td key={i} className="py-3 text-right font-mono text-[12.5px] tabular-nums last:pr-4">
                {formatRate(v)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function UsageSettings({
  plan,
  window: usageWindow,
  renewalPending,
  onUpgrade,
  maxHref,
  credits,
  creditAmounts,
  creditRange,
  creditFee,
  onBuyCredits,
  buyingCredits,
  rates,
}: UsageSettingsProps): React.JSX.Element {
  const [buying, setBuying] = React.useState(false);

  return (
    <>
      <UsageCard
        plan={plan}
        window={usageWindow}
        renewalPending={renewalPending}
        maxHref={maxHref}
      />

      <Group title="Credits" className="mt-6">
        <Row
          label={
            <span title={`Exactly ${exactUSD.format(credits / 1_000_000_000)}`}>
              {formatBalance(credits)}
            </span>
          }
          description="Used after your plan allowance runs out."
          control={
            <Button variant="secondary" onClick={() => setBuying(true)}>
              Buy credits
            </Button>
          }
        />
      </Group>

      {plan === "free" && onUpgrade && (
        <Group className="mt-6">
          <Row
            label="Need more room?"
            description="Pro has a much larger allowance, plus Heavy and more models."
            control={
              <button
                type="button"
                onClick={onUpgrade}
                className="flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-inverse px-4 text-[13.5px] font-medium text-on-inverse transition-[opacity,transform] duration-150 hover:opacity-85 active:scale-[0.97]"
              >
                See Pro
                <ArrowUpRight className="size-3.5" />
              </button>
            }
          />
        </Group>
      )}

      <Group title="Rates per 1M tokens">
        <RatesTable rates={rates} />
      </Group>

      <BuyCreditsDialog
        open={buying}
        onClose={() => setBuying(false)}
        amounts={creditAmounts}
        range={creditRange}
        fee={creditFee}
        onBuy={onBuyCredits}
        buying={buyingCredits}
      />
    </>
  );
}
