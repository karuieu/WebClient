"use client";

import * as React from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { AlertCircle, ChevronDown } from "@/components/kit/icons";
import { cx } from "@/lib/ui/cx";
import type { MessageStep } from "@/lib/messages/messageBlocks";

const spring = { type: "spring", bounce: 0, duration: 0.4 } as const;

export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function plural(count: number, singular: string, pluralForm: string): string {
  return count === 1 ? `1 ${singular}` : `${count} ${pluralForm}`;
}

function summarize(steps: MessageStep[]): string {
  const parts: string[] = [];
  if (steps.some((step) => step.kind === "thought")) parts.push("Thought");

  const sources = steps.reduce((sum, step) => (step.kind === "search" ? sum + step.sources.length : sum), 0);
  if (steps.some((step) => step.kind === "search")) {
    parts.push(sources ? plural(sources, "source", "sources") : "Searched");
  }

  const pages = steps.filter((step) => step.kind === "page" && step.status === "ok").length;
  if (pages) parts.push(plural(pages, "page", "pages"));

  const unopened = steps.filter((step) => step.kind === "page" && step.status === "error").length;
  if (unopened) parts.push(`${plural(unopened, "page", "pages")} not opened`);

  const images = steps.filter((step) => step.kind === "vision").length;
  if (images) parts.push(plural(images, "image", "images"));

  const memoryReads = steps.reduce(
    (sum, step) => (step.kind === "memoryRead" ? sum + step.files.length : sum),
    0,
  );
  if (memoryReads) parts.push("Memory read");

  const memory = steps.filter((step): step is Extract<MessageStep, { kind: "memory" }> => step.kind === "memory");
  if (memory.some((step) => step.action === "edit")) parts.push("Memory updated");
  else if (memory.length) parts.push("Memory suggestion");

  const tools = steps.filter((step) => step.kind === "tool").length;
  if (tools) parts.push(plural(tools, "tool", "tools"));

  const skills = steps.reduce((sum, step) => (step.kind === "skills" ? sum + step.names.length : sum), 0);
  if (skills) parts.push(plural(skills, "skill", "skills"));

  const files = steps.reduce((sum, step) => (step.kind === "files" ? sum + step.paths.length : sum), 0);
  if (files) parts.push(plural(files, "file", "files"));

  const artifacts = steps.reduce(
    (sum, step) => (step.kind === "artifacts" ? sum + step.titles.length : sum),
    0,
  );
  if (artifacts) parts.push(plural(artifacts, "artifact", "artifacts"));

  const kept = steps.filter((step): step is Extract<MessageStep, { kind: "version" }> => step.kind === "version");
  if (kept.some((step) => step.status === "error")) parts.push("Version not kept");
  else if (kept.length) parts.push("Version kept");

  return parts.join(" · ");
}

function StepLabel({ children, live }: { children: React.ReactNode; live?: boolean }) {
  return (
    <p className="text-label mb-2 flex items-center gap-2 text-muted">
      <span className={cx("size-1.5 rounded-full", live ? "bg-fg" : "bg-line-strong")} />
      {children}
    </p>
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

interface StepProps {
  step: MessageStep;
  live: boolean;
}

function Step({ step, live }: StepProps) {
  switch (step.kind) {
    case "thought":
      return (
        <div>
          <StepLabel live={live}>Thought</StepLabel>
          <p className="whitespace-pre-wrap pl-3.5 text-[14px] leading-relaxed text-muted">{step.text}</p>
        </div>
      );
    case "search":
      return (
        <div>
          <StepLabel live={live}>Searched the web</StepLabel>
          <div className="pl-3.5">
            <p className="font-mono text-[12.5px] text-fg">“{step.query}”</p>
            {step.sources.length > 0 ? (
              <ul className="mt-2.5 flex flex-col gap-1">
                {step.sources.map((s) => (
                  <li key={s.url}>
                    <SourceLink url={s.url} title={s.title} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2.5 text-[13.5px] text-muted">No results found.</p>
            )}
          </div>
        </div>
      );
    case "page":
      return (
        <div>
          <StepLabel live={live}>{step.status === "ok" ? "Read a page" : "Couldn't open a page"}</StepLabel>
          <div className="pl-3.5">
            <SourceLink url={step.url} title={step.title || step.url.replace(/^https?:\/\//, "")} />
          </div>
        </div>
      );
    case "vision":
      return (
        <div>
          <StepLabel live={live}>Looked at {step.name}</StepLabel>
          <p className="pl-3.5 text-[14px] leading-relaxed text-muted">{step.description}</p>
        </div>
      );
    case "memoryRead":
      return (
        <div>
          <StepLabel live={live}>
            Read {step.files.length === 1 ? "1 memory file" : `${step.files.length} memory files`}
          </StepLabel>
          <ul className="flex flex-col gap-1 pl-3.5">
            {step.files.map((file) => (
              <li key={file} className="truncate font-mono text-[12.5px] text-fg" title={file}>
                {file}
              </li>
            ))}
          </ul>
        </div>
      );
    case "memory":
      return (
        <div>
          <StepLabel live={live}>{step.action === "edit" ? "Memory updated" : "Memory suggestion"}</StepLabel>
          <p className="pl-3.5 text-[14px] leading-relaxed text-muted">
            {step.file && <span className="mr-2 font-mono text-[12px] text-fg">{step.file}</span>}
            {step.text}
          </p>
        </div>
      );
    case "tool":
      return (
        <div>
          <StepLabel live={live}>Used {step.connector}</StepLabel>
          <p className="pl-3.5 font-mono text-[12.5px] text-fg">
            {step.tool}
            {step.status !== "ok" && (
              <span className="ml-2 text-muted">
                {step.status === "declined" ? "· you declined" : "· didn't work"}
              </span>
            )}
          </p>
        </div>
      );
    case "skills":
      return (
        <div>
          <StepLabel live={live}>
            {step.names.length === 1 ? "Followed a skill" : `Followed ${step.names.length} skills`}
          </StepLabel>
          <ul className="flex flex-col gap-1 pl-3.5">
            {step.names.map((name) => (
              <li key={name} className="truncate text-[14px] text-fg/85">
                {name}
              </li>
            ))}
          </ul>
        </div>
      );
    case "files":
      return (
        <div>
          <StepLabel live={live}>
            Read {step.paths.length === 1 ? "1 file" : `${step.paths.length} files`} from the Library
          </StepLabel>
          <ul className="flex flex-col gap-1 pl-3.5">
            {step.paths.map((path) => (
              <li key={path} className="truncate font-mono text-[12.5px] text-fg" title={path}>
                {path}
              </li>
            ))}
          </ul>
        </div>
      );
    case "artifacts":
      return (
        <div>
          <StepLabel live={live}>
            {step.titles.length === 1 ? "Read an artifact" : `Read ${step.titles.length} artifacts`}
          </StepLabel>
          <ul className="flex flex-col gap-1 pl-3.5">
            {step.titles.map((title, i) => (
              <li key={i} className="truncate text-[14px] text-fg/85" title={title}>
                {title}
              </li>
            ))}
          </ul>
        </div>
      );
    case "version":
      return (
        <div>
          <StepLabel live={live}>
            {step.status === "ok"
              ? "Kept a version of a Library file"
              : "Couldn't keep a version of a Library file"}
          </StepLabel>
          <p className="truncate pl-3.5 font-mono text-[12.5px] text-fg" title={step.path}>
            {step.path}
          </p>
        </div>
      );
    default:
      return null;
  }
}

interface ProcessingProps {
  steps: MessageStep[];
  status?: string | null;
}

export function Processing({ steps, status }: ProcessingProps): React.JSX.Element | null {
  const reduceMotion = useReducedMotion();
  const [open, setOpen] = React.useState(false);
  const id = React.useId();

  const notices = steps.filter((s): s is Extract<MessageStep, { kind: "notice" }> => s.kind === "notice");
  const visible = steps.filter((s) => s.kind !== "notice");
  const hasVisible = visible.length > 0;
  const summary = summarize(visible);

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

      <AnimatePresence initial={false}>
        {open && hasVisible && (
          <motion.div
            id={id}
            key="steps"
            initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
            animate={reduceMotion ? { opacity: 1 } : { height: "auto", opacity: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0, transition: { duration: 0.2 } }}
            transition={reduceMotion ? { duration: 0.15 } : spring}
            className="overflow-hidden"
          >
            <div className="relative mt-2 flex flex-col gap-5 pb-2 pl-[3px]">
              <span aria-hidden="true" className="absolute bottom-3 left-[5.5px] top-2 w-px bg-line" />
              {visible.map((s, i) => (
                <div key={i} className="relative">
                  <Step step={s} live={!!status && i === visible.length - 1} />
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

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
