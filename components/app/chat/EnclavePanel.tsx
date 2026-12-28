"use client";

import * as React from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Button } from "@/components/kit/Button";
import { ArrowUpRight, Check, ChevronDown, X } from "@/components/kit/icons";
import { Sheet } from "@/components/kit/Sheet";
import { Spinner } from "@/components/kit/Spinner";
import { useMediaQuery } from "@/components/kit/useMounted";
import { commitUrl, releaseNotesUrl } from "@/lib/enclave/phalaGateway";
import type { EnclaveVerification } from "@/lib/chat/inference";
import { tinfoilReleaseUrl } from "@/lib/enclave/tinfoilVerifier";
import { cx } from "@/lib/ui/cx";

const TITLE = "What your browser checked";
const WIDTH = 360;
const DOCKED = "(min-width: 1024px)";

type Fact = { label: string; value: string; href?: string };

type Section = {
  title: string;
  result: string;
  checked: boolean;
  text: string;
  facts: Fact[];
  link?: { label: string; href: string };
};

const MEMORY_LEAD = "Your memory is being updated right now, by a separate model that goes through the same gateway.";

function memorySection(memory: EnclaveVerification["phala"] | null): Section {
  if (!memory) {
    return {
      title: "Memory",
      result: "Couldn't be checked",
      checked: false,
      text: `${MEMORY_LEAD} Your browser couldn't check where that model runs just now.`,
      facts: [],
    };
  }
  const { router } = memory;
  if (!router) {
    return {
      title: "Memory",
      result: "Checked by Phala",
      checked: false,
      text: `${MEMORY_LEAD} The gateway checks that model's enclave; your browser doesn't check it itself.`,
      facts: [],
    };
  }
  return {
    title: "Memory",
    result: "Tinfoil, AMD SEV-SNP",
    checked: true,
    text: `${MEMORY_LEAD} The gateway passes it to Tinfoil's router. Your browser checked AMD's signature on the router's enclave and its release, as for your messages.`,
    facts: [
      { label: "Release", value: router.release, href: tinfoilReleaseUrl(router.release) },
      { label: "TLS key fingerprint", value: router.fingerprint },
    ],
  };
}

function modelSection(router: EnclaveVerification["phala"]["router"]): Section {
  if (!router) {
    return {
      title: "Model",
      result: "Checked by Phala",
      checked: false,
      text: "Phala's gateway checks the model's enclave before it passes your message on. Your browser doesn't check that enclave itself.",
      facts: [],
    };
  }
  return {
    title: "Model",
    result: "Tinfoil, AMD SEV-SNP",
    checked: true,
    text:
      "The gateway passes your message to Tinfoil's router. Your browser checked AMD's signature on its enclave and that it runs a release from Tinfoil's public repository. The router then checks the model's own enclave.",
    facts: [
      { label: "Release", value: router.release, href: tinfoilReleaseUrl(router.release) },
      { label: "TLS key fingerprint", value: router.fingerprint },
    ],
  };
}

function searchSection(karui: EnclaveVerification["karui"]): Section {
  if (!karui) {
    return {
      title: "Web search",
      result: "Couldn't be checked",
      checked: false,
      text: "Karui searches the web and opens pages through our own enclave. Your browser couldn't check it just now, and nothing is sent to it until it can. Your messages to the model don't go through it.",
      facts: [],
    };
  }
  return {
    title: "Web search",
    result: "Karui, AMD SEV-SNP",
    checked: true,
    text: "Karui searches the web and opens pages through our own enclave. Your browser checked AMD's signature on it and that it runs a build this app accepts, and encrypts each request to it. The search provider gets the query, but not your IP address or account.",
    facts: [
      { label: "Enclave measurement", value: karui.measurement },
      { label: "SHA-256 of the enclave's key", value: karui.keyFingerprint },
      { label: "Checked", value: karui.checkedAt.toLocaleString() },
    ],
  };
}

function sectionsOf({ phala, karui, memory }: EnclaveVerification): Section[] {
  const { checkedAt, measurement, keyFingerprint, release, router } = phala;
  return [
    {
      title: "Hardware",
      result: "Intel TDX",
      checked: true,
      text:
        "Phala's gateway runs in an isolated enclave. Your browser checked Intel's signature on it and that the gateway is Phala's.",
      facts: [
        { label: "Enclave measurement", value: measurement },
        { label: "Checked", value: checkedAt.toLocaleString() },
      ],
    },
    {
      title: "Encryption",
      result: "In your browser",
      checked: true,
      text:
        "Your browser encrypts each message to a key held in Phala's enclave. Karui's servers pass it on without being able to read it.",
      facts: [
        { label: "SHA-256 of the gateway's key", value: keyFingerprint },
        { label: "Cipher", value: "ML-KEM-768 with X25519, AES-256-GCM" },
      ],
    },
    {
      title: "Code",
      result: release.reviewed ? "Reviewed by Karui" : "Not reviewed by Karui yet",
      checked: release.reviewed,
      text: release.reviewed
        ? "The gateway is built from Phala's public repository, and we reviewed this release."
        : "This release points to Phala's public repository. We haven't reviewed it yet, so we can't confirm that's the code it runs.",
      facts: [
        { label: "Commit", value: release.commit, href: commitUrl(release.commit) },
        { label: "Configuration hash", value: release.composeHash },
      ],
      link: { label: "Phala's release notes", href: releaseNotesUrl(release.composeHash) },
    },
    modelSection(router),
    searchSection(karui),
    ...(memory === undefined ? [] : [memorySection(memory)]),
  ];
}

function SectionRow({ section, open, onToggle }: { section: Section; open: boolean; onToggle: () => void }) {
  const reduce = useReducedMotion();
  const id = React.useId();
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
        className="flex min-h-14 w-full cursor-pointer items-center gap-3 px-5 text-left transition-colors duration-150 hover:bg-surface"
      >
        <span className="text-[14.5px] font-medium tracking-[-0.01em]">{section.title}</span>
        <span className="ml-auto flex min-w-0 items-center gap-2 text-right text-[13px] text-muted">
          {section.result}
          {section.checked && <Check className="size-3.5 shrink-0 text-ok" />}
        </span>
        <ChevronDown
          className={cx(
            "size-3.5 shrink-0 text-muted transition-transform duration-300 ease-out-soft",
            open && "rotate-180",
          )}
        />
      </button>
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
            <div className="px-5 pb-5 pt-2">
              <p className="text-pretty text-[13.5px] leading-relaxed text-muted">{section.text}</p>
              {section.facts.length > 0 && (
                <dl className="mt-3 space-y-3">
                  {section.facts.map((fact) => (
                    <div key={fact.label}>
                      <dt className="text-[12px] text-muted">{fact.label}</dt>
                      <dd className="mt-0.5 break-all font-mono text-[12px] leading-relaxed">
                        {fact.href ? (
                          <a
                            href={fact.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline underline-offset-4"
                          >
                            {fact.value}
                          </a>
                        ) : (
                          fact.value
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              {section.link && (
                <a
                  href={section.link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3 inline-flex items-center gap-1 text-[13.5px] font-medium underline-offset-4 hover:underline"
                >
                  {section.link.label}
                  <ArrowUpRight className="size-3" />
                </a>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

type Outcome = { verification: EnclaveVerification } | { error: string } | null;

function Verification({ verify }: { verify: () => Promise<EnclaveVerification> }) {
  const [outcome, setOutcome] = React.useState<Outcome>(null);
  const [openTitle, setOpenTitle] = React.useState<string | null>(null);
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    let current = true;
    setOutcome(null);
    verify().then(
      (verification) => {
        if (current) setOutcome({ verification });
      },
      (error: unknown) => {
        if (!current) return;
        const message = error instanceof Error ? error.message : "Couldn't check the enclave.";
        setOutcome({ error: message });
      },
    );
    return () => {
      current = false;
    };
  }, [attempt, verify]);

  if (!outcome) {
    return (
      <p role="status" className="flex min-h-14 items-center gap-2.5 px-5 text-[14px] text-muted">
        <Spinner className="size-3.5" />
        Checking in your browser…
      </p>
    );
  }
  if ("error" in outcome) {
    return (
      <div role="alert" className="px-5 py-4">
        <p className="text-pretty text-[14px] leading-relaxed text-muted">{outcome.error}</p>
        <Button variant="secondary" className="mt-4" onClick={() => setAttempt((count) => count + 1)}>
          Check again
        </Button>
      </div>
    );
  }
  return (
    <div className="divide-y divide-line border-b border-line">
      {sectionsOf(outcome.verification).map((section) => (
        <SectionRow
          key={section.title}
          section={section}
          open={openTitle === section.title}
          onToggle={() => setOpenTitle((title) => (title === section.title ? null : section.title))}
        />
      ))}
    </div>
  );
}

export type EnclavePanelProps = {
  model: string;
  verify: () => Promise<EnclaveVerification>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function EnclavePanel({ model, verify, open, onOpenChange }: EnclavePanelProps): React.JSX.Element {
  const reduce = useReducedMotion();
  const docked = useMediaQuery(DOCKED);
  const close = React.useCallback(() => onOpenChange(false), [onOpenChange]);

  React.useEffect(() => {
    if (!open || !docked) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, docked, close]);

  const body = <Verification key={model} verify={verify} />;
  return (
    <>
      <AnimatePresence initial={false}>
        {open && docked && (
          <motion.aside
            aria-label={TITLE}
            initial={{ width: 0 }}
            animate={{ width: WIDTH }}
            exit={{ width: 0 }}
            transition={reduce ? { duration: 0 } : { type: "spring", bounce: 0, duration: 0.45 }}
            className="h-full shrink-0 overflow-hidden border-l border-line"
          >
            <div className="flex h-full flex-col" style={{ width: WIDTH }}>
              <div className="flex h-14 shrink-0 items-center justify-between border-b border-line pl-5 pr-2">
                <h2 className="text-[14px] font-medium tracking-[-0.01em]">{TITLE}</h2>
                <button
                  type="button"
                  onClick={close}
                  aria-label="Close"
                  className="grid size-9 cursor-pointer place-items-center rounded-full text-muted transition-[background-color,color,transform] duration-150 hover:bg-surface-2 hover:text-fg active:scale-[0.94]"
                >
                  <X className="size-4" />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">{body}</div>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>
      <Sheet open={open && !docked} onClose={close} title={TITLE}>
        {body}
      </Sheet>
    </>
  );
}
