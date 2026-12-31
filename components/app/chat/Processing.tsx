"use client";

import * as React from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { CodeBlock } from "@/components/app/chat/CodeBlock";
import { INLINE_LINK, MessageLink } from "@/components/app/chat/Markdown";
import { AlertCircle, ChevronDown, ChevronRight } from "@/components/kit/icons";
import { cx } from "@/lib/ui/cx";
import { domainOf } from "@/lib/ui/domainOf";
import { splitFirstSentence } from "@/lib/messages/firstSentence";
import type { MessageStep } from "@/lib/messages/messageBlocks";
import { summarizeSteps } from "@/lib/messages/stepSummary";
import { openSkillNext } from "@/lib/ui/skillToOpen";

const spring = { type: "spring", bounce: 0, duration: 0.4 } as const;

function Unfold({ id, open, children }: { id: string; open: boolean; children: React.ReactNode }) {
  const reduceMotion = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          id={id}
          initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
          animate={reduceMotion ? { opacity: 1 } : { height: "auto", opacity: 1 }}
          exit={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0, transition: { duration: 0.2 } }}
          transition={reduceMotion ? { duration: 0.15 } : spring}
          className="overflow-hidden"
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function SourceLink({ url, title }: { url: string; title: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="group flex items-baseline gap-3 rounded-lg py-0.5 text-[13.5px]"
    >
      <span className="w-32 shrink-0 truncate font-mono text-[11.5px] text-muted">{domainOf(url)}</span>
      <span className="min-w-0 truncate text-fg/85 underline decoration-transparent underline-offset-[3px] transition-colors duration-150 group-hover:decoration-line-strong">
        {title}
      </span>
    </a>
  );
}

function SkillLink({ name }: { name: string }) {
  return (
    <Link href="/workspace?tab=skills" onNavigate={() => openSkillNext(name)} className={INLINE_LINK}>
      {name}
    </Link>
  );
}

function pageLabel({ status, from }: Extract<MessageStep, { kind: "page" }>): string {
  if (from === "extension") return "Read a page from the extension";
  return status === "ok" ? "Read a page" : "Couldn't open a page";
}

interface Row {
  label: string;
  detail?: React.ReactNode;
  /** What the row unfolds to. */
  body?: React.ReactNode;
}

const paragraph = (text: string) => <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-muted">{text}</p>;

function listRow(
  items: string[],
  one: string,
  many: string,
  show: (item: string) => React.ReactNode = (item) => item,
): Row {
  if (items.length === 1) return { label: one, detail: show(items[0]) };
  return {
    label: many,
    body: (
      <ul className="flex flex-col gap-1 text-[13.5px] text-fg/85">
        {items.map((item, i) => (
          <li key={i} className="truncate" title={item}>{show(item)}</li>
        ))}
      </ul>
    ),
  };
}

function Printed({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <p className="text-label text-muted">{label}</p>
      <pre
        tabIndex={0}
        aria-label={label}
        className="mt-1.5 max-h-72 overflow-auto font-mono text-[12.5px] leading-relaxed text-fg/85 outline-none [overflow-wrap:normal] focus-visible:ring-2 focus-visible:ring-fg"
      >
        {text}
      </pre>
    </div>
  );
}

const TOOL_OUTCOME = { ok: "", declined: " · you declined", error: " · didn't work" } as const;

function rowOf(step: Exclude<MessageStep, { kind: "notice" }>): Row {
  switch (step.kind) {
    case "thought": {
      const { first, rest } = splitFirstSentence(step.text);
      return { label: first, body: rest && paragraph(rest) };
    }
    case "search":
      if (step.sources.length === 0) return { label: "Searched the web", detail: `${step.query} · no results` };
      return {
        label: "Searched the web",
        detail: step.query,
        body: (
          <ul className="flex flex-col gap-1">
            {step.sources.map((source) => (
              <li key={source.url}>
                <SourceLink url={source.url} title={source.title} />
              </li>
            ))}
          </ul>
        ),
      };
    case "page":
      return {
        label: pageLabel(step),
        detail: <MessageLink href={step.url}>{step.title || step.url.replace(/^https?:\/\//, "")}</MessageLink>,
      };
    case "vision":
      return { label: `Looked at ${step.name}`, body: paragraph(step.description) };
    case "memoryRead":
      return listRow(step.files, "Read 1 memory file", `Read ${step.files.length} memory files`);
    case "memory":
      return {
        label: step.action === "edit" ? "Memory updated" : "Memory suggestion",
        detail: step.file,
        body: paragraph(step.text),
      };
    case "tool":
      return { label: `Used ${step.connector}`, detail: step.tool + TOOL_OUTCOME[step.status] };
    case "skills":
      return listRow(
        step.names,
        "Followed a skill",
        `Followed ${step.names.length} skills`,
        (name) => <SkillLink name={name} />,
      );
    case "files":
      return listRow(step.paths, "Read 1 file from the Library", `Read ${step.paths.length} files from the Library`);
    case "artifacts":
      return listRow(step.titles, "Read an artifact", `Read ${step.titles.length} artifacts`);
    case "code":
      return {
        label: step.error ? "Code didn't work" : "Ran code",
        body: (
          <div className="flex flex-col gap-3">
            <CodeBlock language="python" code={step.code} />
            {step.output && <Printed label="Output" text={step.output} />}
            {step.error && <Printed label="Error" text={step.error} />}
          </div>
        ),
      };
    case "version":
      return {
        label: step.status === "ok" ? "Kept a version of a Library file" : "Couldn't keep a version of a Library file",
        detail: step.path,
      };
  }
}

function StepRow({ step, startsOpen }: { step: Exclude<MessageStep, { kind: "notice" }>; startsOpen: boolean }) {
  const [open, setOpen] = React.useState(startsOpen);
  const id = React.useId();
  const { label, detail, body } = rowOf(step);
  const head = (
    <span className="min-w-0">
      {label} {detail && <span className="ml-1 text-fg">{detail}</span>}
    </span>
  );
  if (!body) return <li className="px-4 py-2.5">{head}</li>;
  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={id}
        className="flex w-full cursor-pointer items-center gap-2 px-4 py-2.5 text-left transition-colors duration-150 hover:text-fg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-fg"
      >
        {head}
        <ChevronRight className={cx("size-3.5 shrink-0 transition-transform duration-300 ease-out-soft", open && "rotate-90")} />
      </button>
      <Unfold id={id} open={open}>
        <div className="px-4 pb-3">{body}</div>
      </Unfold>
    </li>
  );
}

interface ProcessingProps {
  steps: MessageStep[];
  status?: string | null;
}

export function Processing({ steps, status }: ProcessingProps): React.JSX.Element | null {
  const [open, setOpen] = React.useState(false);
  const id = React.useId();

  const notices = steps.filter((s): s is Extract<MessageStep, { kind: "notice" }> => s.kind === "notice");
  const visible = steps.filter((s) => s.kind !== "notice");
  const hasVisible = visible.length > 0;
  const summary = summarizeSteps(visible);

  if (!hasVisible && !status && !notices.length) return null;

  return (
    <div className="mb-4">
      {(hasVisible || status) && (
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls={id}
          disabled={!hasVisible}
          className="group flex h-8 cursor-pointer items-center gap-2 rounded-full pr-2 font-mono text-[12px] text-muted transition-colors duration-150 hover:text-fg disabled:cursor-default"
        >
          {status ? (
            <>
              <span className="inline-block size-3 animate-spin rounded-full border-[1.5px] border-line-strong border-t-fg motion-reduce:animate-none" />
              <span className="text-shimmer" aria-live="polite">
                {status}
              </span>
            </>
          ) : (
            <span>{summary}</span>
          )}
          {hasVisible && (
            <ChevronDown
              className={cx("size-3.5 transition-transform duration-300 ease-out-soft", open && "rotate-180")}
            />
          )}
        </button>
      )}

      <Unfold id={id} open={open && hasVisible}>
        <ul className="mt-2 divide-y divide-line rounded-2xl border border-line text-[14px] leading-relaxed text-muted [overflow-wrap:anywhere]">
          {visible.map((step, i) => (
            <StepRow key={i} step={step} startsOpen={visible.length === 1 && step.kind === "code"} />
          ))}
        </ul>
      </Unfold>

      {notices.map((n, i) => (
        <div
          key={i}
          className="mt-3 flex items-start gap-2.5 rounded-2xl border border-line bg-surface px-4 py-3 text-[13.5px] leading-relaxed text-muted"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-fg" />
          <p>{n.text}</p>
        </div>
      ))}
    </div>
  );
}
