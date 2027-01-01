"use client";

import * as React from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  AlertCircle,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Ellipsis,
  GitBranch,
  Lock,
  Pencil,
  RotateCcw,
} from "@/components/kit/icons";
import { LogoMark } from "@/components/kit/Logo";
import { Menu } from "@/components/kit/Menu";
import { Spinner } from "@/components/kit/Spinner";
import { type ArtifactType, codeLanguageOf } from "@/lib/artifacts/artifacts";
import { cx } from "@/lib/ui/cx";
import { composerCodeBlocks } from "@/lib/ui/composerCode";
import { composerListItems } from "@/lib/ui/composerLists";
import { withoutUnfinishedLink } from "@/lib/ui/unfinishedLink";
import { webLinks } from "@/lib/ui/webLinks";
import { AttachmentViewer, FileTile, type ViewerAttachment } from "@/components/app/chat/AttachmentViewer";
import { Markdown, MessageLink } from "@/components/app/chat/Markdown";
import { type CopiedPart, writeMentionClipboard } from "@/components/app/mentionClipboard";
import { PageCard, type PageCardData } from "@/components/app/chat/PageCard";
import { type PhotoSource, PhotoTile } from "@/components/app/chat/Photo";
import { Processing } from "@/components/app/chat/Processing";
import { Preparation } from "@/components/app/chat/Preparation";
import { type MessageStep, type PreparationSegment, sourcesOf } from "@/lib/messages/messageBlocks";
import type { QuestionData } from "@/components/app/chat/Questions";

type Variant = { index: number; total: number };

type UserMessageData = {
  id: string;
  role: "user";
  text: string;
  quote?: string | null;
  images?: PhotoSource[];
  files?: { name: string; content: string; meta?: string }[];
  mentions?: MessageMention[];
  variant?: Variant;
  decryptionFailed?: boolean;
};

export type ArtifactMention = {
  at: number;
  label: string;
  kind: "artifact";
  chatId: string;
  path: string;
  type: ArtifactType;
};
export type MessageMention = {
  at: number;
  label: string;
  kind: "skill";
  id: string;
  source: "user" | "karui";
} | ArtifactMention;

function splitMentions(text: string, mentions: MessageMention[] = []): (string | MessageMention)[] {
  const parts: (string | MessageMention)[] = [];
  let from = 0;
  for (const mention of [...mentions].sort((a, b) => a.at - b.at)) {
    parts.push(text.slice(from, mention.at), mention);
    from = mention.at;
  }
  parts.push(text.slice(from));
  return parts;
}

export type ArtifactData = {
  id: string;
  title: string;
  type: ArtifactType;
  path?: string;
  files?: number;
  slides?: number;
  streaming?: boolean;
  edit?: boolean;
  library?: { path: string; saved: boolean; saving?: boolean; change?: ArtifactChange };
  chat?: { version?: number; change?: ArtifactChange };
};

export type ArtifactChange =
  | { kind: "updated" }
  | { kind: "edited"; count: number }
  | { kind: "failed"; reason: string };

export type SkillDraftData = {
  id: string;
  name: string;
  description: string;
  content: string;
  status: "new" | "update" | "saved";
  saving?: boolean;
  streaming?: boolean;
};

type AssistantMessageData = {
  id: string;
  role: "assistant";
  text: string;
  copyText?: string;
  steps?: MessageStep[];
  pages?: { url: string; card: PageCardData }[];
  preparation?: PreparationSegment[];
  artifacts?: ArtifactData[];
  skills?: SkillDraftData[];
  questions?: QuestionData[];
  model?: string;
  stopped?: boolean;
  streaming?: boolean;
  status?: string | null;
  error?: string | null;
  retryLabel?: string;
  variant?: Variant;
  decryptionFailed?: boolean;
};

export type MessageData = UserMessageData | AssistantMessageData;

const spring = { type: "spring", bounce: 0, duration: 0.45 } as const;

interface ActionButtonProps {
  label: string;
  onClick?: () => void;
  children: React.ReactNode;
}

// Without a hover, a tap focuses the message, which its tabIndex allows, and that shows its actions.
const shownOnDemand =
  "pointer-events-none opacity-0 group-hover/msg:pointer-events-auto group-hover/msg:opacity-100 group-has-[:focus-visible]/msg:pointer-events-auto group-has-[:focus-visible]/msg:opacity-100 [@media(hover:none)]:group-focus-within/msg:pointer-events-auto [@media(hover:none)]:group-focus-within/msg:opacity-100";

const actionButton =
  "grid size-8 cursor-pointer place-items-center rounded-full text-muted transition-[background-color,color,transform] duration-150 hover:bg-surface hover:text-fg active:scale-[0.92] pointer-coarse:size-10";

function ActionButton({ label, onClick, children }: ActionButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={actionButton}
    >
      {children}
    </button>
  );
}

function CopyButton({ text, html }: { text: string; html?: string }) {
  const [done, setDone] = React.useState(false);
  return (
    <ActionButton
      label={done ? "Copied" : "Copy"}
      onClick={async () => {
        try {
          if (html) {
            await navigator.clipboard.write([
              new ClipboardItem({
                "text/plain": new Blob([text], { type: "text/plain" }),
                "text/html": new Blob([html], { type: "text/html" }),
              }),
            ]);
          } else {
            await navigator.clipboard.writeText(text);
          }
          setDone(true);
          setTimeout(() => setDone(false), 1600);
        } catch {}
      }}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={done ? "done" : "copy"}
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.8 }}
          transition={{ type: "spring", bounce: 0, duration: 0.25 }}
          className="grid place-items-center"
        >
          {done ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        </motion.span>
      </AnimatePresence>
    </ActionButton>
  );
}

function VariantSwitch({
  of,
  variant,
  onVariant,
}: {
  of: "answer" | "version";
  variant: Variant | undefined;
  onVariant?: (dir: -1 | 1) => void;
}) {
  if (!variant || variant.total < 2) return null;
  return (
    <div className="ml-1 flex items-center font-mono text-[11.5px] text-muted">
      <ActionButton label={`Previous ${of}`} onClick={() => onVariant?.(-1)}>
        <ChevronLeft className="size-3.5" />
      </ActionButton>
      <span className="min-w-8 text-center tabular-nums">
        {variant.index}/{variant.total}
      </span>
      <ActionButton label={`Next ${of}`} onClick={() => onVariant?.(1)}>
        <ChevronRight className="size-3.5" />
      </ActionButton>
    </div>
  );
}

function Undecryptable() {
  return (
    <p className="flex items-center gap-2 text-[14px] italic text-muted">
      <Lock className="size-3.5" />
      This message can&apos;t be decrypted on this device.
    </p>
  );
}

function linkMessageText(text: string): React.ReactNode {
  const parts: React.ReactNode[] = [];
  let offset = 0;
  for (const { start, end, href } of webLinks(text)) {
    parts.push(
      text.slice(offset, start),
      <MessageLink href={href} key={start}>{text.slice(start, end)}</MessageLink>,
    );
    offset = end;
  }
  if (parts.length === 0) return text;
  parts.push(text.slice(offset));
  return parts;
}

function userMessageText(
  text: string,
  mentionAts: number[],
  renderInline: (from: number, to: number) => React.ReactNode,
): React.ReactNode {
  const parts: React.ReactNode[] = [];
  let offset = 0;
  const listItems = composerListItems(text, composerCodeBlocks(text), mentionAts);
  for (const { start, markerStart, markerEnd, end } of listItems) {
    const marker = text.slice(markerStart, markerEnd).trimEnd();
    const bullet = /^[-*+]/.test(marker);
    parts.push(
      <React.Fragment key={`text-${offset}`}>{renderInline(offset, start)}</React.Fragment>,
      <span key={`item-${start}`} className="flex [&+&]:mt-1.5">
        <span className="shrink-0 whitespace-pre">{text.slice(start, markerStart)}</span>
        <span className="min-w-6 shrink-0 whitespace-pre pr-1.5 text-right text-muted">
          {bullet ? (
            <>
              <span className="text-subtle">•</span>
              {marker.slice(1)}
            </>
          ) : (
            <span className="font-mono text-[0.85em]">{marker}</span>
          )}
        </span>
        <span className="min-w-0">{renderInline(markerEnd, end)}</span>
      </span>,
    );
    offset = end + (text[end] === "\n" ? 1 : 0);
  }
  if (parts.length === 0) return renderInline(0, text.length);
  parts.push(<React.Fragment key={`text-${offset}`}>{renderInline(offset, text.length)}</React.Fragment>);
  return parts;
}

function ArtifactGlyph({ type }: { type: ArtifactType }): React.JSX.Element {
  if (type === "code") {
    return (
      <div
        aria-hidden="true"
        className="flex h-16 w-14 shrink-0 flex-col gap-1.5 rounded-lg border border-line bg-bg p-2"
      >
        <span className="h-1 w-1/2 rounded-full bg-line-strong" />
        <span className="ml-2 h-1 w-2/3 rounded-full bg-line" />
        <span className="ml-2 h-1 w-1/2 rounded-full bg-line" />
        <span className="ml-4 h-1 w-1/3 rounded-full bg-line" />
        <span className="h-1 w-2/5 rounded-full bg-line-strong" />
        <span className="ml-2 h-1 w-3/5 rounded-full bg-line" />
      </div>
    );
  }
  if (type === "slides") {
    return (
      <div
        aria-hidden="true"
        className="flex h-16 w-14 shrink-0 flex-col justify-center gap-1.5 rounded-lg border border-line bg-bg px-1.5"
      >
        {[0, 1].map((i) => (
          <span
            key={i}
            className="flex aspect-video w-full flex-col justify-center gap-0.5 rounded-[3px] border border-line-strong px-1"
          >
            <span className="h-0.5 w-3/5 rounded-full bg-line-strong" />
            <span className="h-0.5 w-2/5 rounded-full bg-line" />
          </span>
        ))}
      </div>
    );
  }
  return (
    <div
      aria-hidden="true"
      className="flex h-16 w-14 shrink-0 flex-col gap-1.5 rounded-lg border border-line bg-bg p-2"
    >
      <span className="h-1.5 w-3/4 rounded-full bg-line-strong" />
      <span className="h-1 w-full rounded-full bg-line" />
      <span className="h-1 w-5/6 rounded-full bg-line" />
      <span className="h-1 w-full rounded-full bg-line" />
      <span className="h-1 w-2/3 rounded-full bg-line" />
    </div>
  );
}

interface UserMessageProps {
  message: UserMessageData;
  isLast?: boolean;
  enter?: boolean;
  onEdit?: () => void;
  onVariant?: (dir: -1 | 1) => void;
  onOpenArtifact?: (mention: ArtifactMention) => void;
}

export function UserMessage({
  message,
  isLast,
  enter = true,
  onEdit,
  onVariant,
  onOpenArtifact,
}: UserMessageProps): React.JSX.Element {
  const reduce = useReducedMotion();
  const [previewed, setPreviewed] = React.useState<number | null>(null);
  const parts = splitMentions(message.text, message.mentions);
  const mentions = parts.filter((part) => typeof part !== "string");
  const renderMention = (part: MessageMention, key: string): React.ReactNode => {
    if (part.kind === "skill") return <span key={key} className="text-link">{part.label}</span>;
    if (!onOpenArtifact) {
      return (
        <span key={key} className="text-link underline decoration-link/40 underline-offset-[3px]">
          {part.label}
        </span>
      );
    }
    return (
      <span
        key={key}
        role="button"
        tabIndex={0}
        title={`Open ${part.label}`}
        onClick={() => onOpenArtifact(part)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          onOpenArtifact(part);
        }}
        className="cursor-pointer rounded-[3px] text-link underline decoration-link/40 underline-offset-[3px] transition-[text-decoration-color] duration-150 hover:decoration-link focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg"
      >
        {part.label}
      </span>
    );
  };
  let nextMention = 0;
  const renderInline = (from: number, to: number): React.ReactNode[] => {
    const nodes: React.ReactNode[] = [];
    for (
      let mention = mentions[nextMention];
      mention && mention.at <= to;
      mention = mentions[++nextMention]
    ) {
      nodes.push(
        <React.Fragment key={`text-${nextMention}`}>
          {linkMessageText(message.text.slice(from, mention.at))}
        </React.Fragment>,
        renderMention(mention, `mention-${nextMention}`),
      );
      from = mention.at;
    }
    nodes.push(
      <React.Fragment key={`text-${nextMention}`}>
        {linkMessageText(message.text.slice(from, to))}
      </React.Fragment>,
    );
    return nodes;
  };
  const copied = writeMentionClipboard(parts.map((part): CopiedPart => {
    if (typeof part === "string") return part;
    if (part.kind === "skill") return { kind: "skill", id: part.id, source: part.source, label: part.label };
    return { kind: "artifact", chatId: part.chatId, path: part.path, title: part.label, type: part.type };
  }));
  const attachments: ViewerAttachment[] = [
    ...(message.images ?? []).map((img) => ({ kind: "image" as const, ...img })),
    ...(message.files ?? []).map((f) => ({ kind: "file" as const, ...f })),
  ];

  return (
    <motion.div
      initial={enter && (reduce ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.98 })}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={spring}
      tabIndex={-1}
      className="group/msg flex flex-col items-end gap-2 outline-none"
    >
      {attachments.length > 0 && (
        <div className="flex max-w-[85%] flex-wrap justify-end gap-2">
          {attachments.map((attachment, index) =>
            attachment.kind === "image" ? (
              <PhotoTile key={index} photo={attachment} onOpen={() => setPreviewed(index)} />
            ) : (
              <button
                key={index}
                type="button"
                onClick={() => setPreviewed(index)}
                aria-label={`Preview ${attachment.name}`}
                className="block cursor-pointer rounded-2xl transition-[filter] duration-150 hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg"
              >
                <FileTile name={attachment.name} content={attachment.content} meta={attachment.meta} />
              </button>
            ),
          )}
          <AttachmentViewer
            attachments={attachments}
            index={previewed}
            onIndexChange={setPreviewed}
            onClose={() => setPreviewed(null)}
          />
        </div>
      )}

      <div className="max-w-[85%] origin-bottom-right rounded-[20px] rounded-br-md bg-surface-2 px-4 py-2.5 text-[0.9375rem] leading-relaxed">
        {message.decryptionFailed ? (
          <Undecryptable />
        ) : (
          <>
            {message.quote && (
              <p className="mb-2 line-clamp-3 border-l-2 border-line-strong pl-3 text-[13.5px] text-muted">
                {message.quote}
              </p>
            )}
            <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
              {userMessageText(message.text, mentions.map(({ at }) => at), renderInline)}
            </p>
          </>
        )}
      </div>
      <div className="-mb-5 flex items-center empty:hidden pointer-coarse:-mb-7 pointer-coarse:-mr-1">
        {!message.decryptionFailed && (
          <div
            className={cx(
              "flex transition-opacity duration-150",
              shownOnDemand,
              isLast && "[@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100",
            )}
          >
            {onEdit && (
              <ActionButton label="Edit" onClick={onEdit}>
                <Pencil className="size-3.5" />
              </ActionButton>
            )}
            <CopyButton text={copied.text} html={message.mentions?.length ? copied.html : undefined} />
          </div>
        )}
        <VariantSwitch of="version" variant={message.variant} onVariant={onVariant} />
      </div>
    </motion.div>
  );
}

function changeStatus(change: ArtifactChange, path: string): string {
  if (change.kind === "failed") return `Not changed · ${change.reason}`;
  if (change.kind === "updated") return `Updated · ${path}`;
  return `Edited · ${change.count === 1 ? "1 change" : `${change.count} changes`} · ${path}`;
}

const KIND = { markdown: "Doc", html: "Site", code: "Code", slides: "Slides" } as const;

function formatOf({ type, path, files, slides }: ArtifactData): string {
  if (type === "code") return codeLanguageOf(path).label;
  if (type === "slides") return slides === 1 ? "1 slide" : `${slides ?? 0} slides`;
  if (files) return `${files} files`;
  return type === "markdown" ? "Markdown" : "HTML";
}

function artifactStatus(artifact: ArtifactData): string {
  const { type, streaming, edit, library, chat } = artifact;
  const kind = KIND[type];
  if (streaming) {
    return library?.change ? "Changing the Library file…" : `${edit ? "Changing" : "Writing"} ${kind.toLowerCase()}…`;
  }
  if (chat?.change) return changeStatus(chat.change, `v${chat.version}`);
  if (chat?.version && chat.version > 1) return `${kind} · v${chat.version}`;
  if (!library) return `${kind} · ${formatOf(artifact)}`;
  if (library.change) return changeStatus(library.change, library.path);
  if (library.saving) return "Saving to the Library…";
  return library.saved ? `In the Library · ${library.path}` : `${kind} · not in the Library`;
}

const pill =
  "flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-[13px] font-medium transition-[background-color,opacity,transform] duration-150 active:scale-[0.97] disabled:pointer-events-none";

function ArtifactCard({
  artifact,
  onOpen,
  onDownload,
  onSave,
}: {
  artifact: ArtifactData;
  onOpen?: (a: ArtifactData) => void;
  onDownload?: (a: ArtifactData) => void;
  onSave?: (a: ArtifactData) => void;
}) {
  const { library } = artifact;
  const status = artifactStatus(artifact);
  const failed = (library ?? artifact.chat)?.change?.kind === "failed";
  const chatFailed = !library && failed;
  const canSave = library && !library.saved && !library.change && onSave;
  const changesExisting = artifact.edit || library?.change;
  const canOpen = onOpen && !chatFailed && (!changesExisting || library?.saved);
  return (
    <div className="my-5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-line bg-elevated p-3 pr-4 shadow-soft">
      <ArtifactGlyph type={artifact.type} />
      <div className="min-w-[9rem] flex-1">
        <p className="truncate text-[14.5px] font-medium tracking-[-0.01em]">{artifact.title}</p>
        <p
          title={status}
          className={cx(
            "mt-0.5 truncate font-mono text-[11.5px]",
            failed ? "text-danger" : "text-muted",
            (artifact.streaming || library?.saving) && "text-shimmer",
          )}
        >
          {status}
        </p>
      </div>
      {!artifact.streaming && (
        <div className="ml-auto flex items-center gap-1">
          {onDownload && !artifact.edit && !chatFailed && (
            <ActionButton
              label="Download"
              onClick={() => onDownload(artifact)}
            >
              <Download className="size-3.5" />
            </ActionButton>
          )}
          {canSave && (
            <button
              type="button"
              onClick={() => onSave(artifact)}
              disabled={library.saving}
              className={cx(pill, "mr-1 bg-inverse text-on-inverse hover:opacity-85")}
            >
              {library.saving && <Spinner inverse className="size-3" />}
              Save to Library
            </button>
          )}
          {canOpen && (
            <button
              type="button"
              onClick={() => onOpen(artifact)}
              className={cx(pill, "bg-elevated ring-1 ring-inset ring-line-strong hover:bg-surface")}
            >
              Open
              <ArrowUpRight className="size-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const SKILL_STATUS = {
  new: "Skill · not saved",
  update: "Skill · replaces yours",
  saved: "Skill · in your skills",
} as const;
const LONG_SKILL = 480;

function SkillCard({ skill, onSave }: { skill: SkillDraftData; onSave?: (s: SkillDraftData) => void }) {
  const [expanded, setExpanded] = React.useState(false);
  const long = skill.content.length > LONG_SKILL;
  let status = "Skill";
  if (skill.streaming) status = "Writing skill…";
  else if (onSave) status = SKILL_STATUS[skill.status];
  return (
    <div className="my-5 overflow-hidden rounded-2xl border border-line bg-elevated shadow-soft">
      <div className="flex items-center gap-4 p-3 pr-4">
        <div
          aria-hidden="true"
          className="grid h-16 w-14 shrink-0 place-items-center rounded-lg border border-line bg-bg"
        >
          <BookOpen className="size-5 text-muted" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14.5px] font-medium tracking-[-0.01em]">{skill.name}</p>
          <p className={cx("mt-0.5 font-mono text-[11.5px] text-muted", skill.streaming && "text-shimmer")}>
            {status}
          </p>
        </div>
        {onSave && !skill.streaming && (
          skill.status === "saved" ? (
            <span className="flex h-8 items-center gap-1.5 px-1 text-[13px] text-muted">
              <Check className="size-3.5" />
              Saved
            </span>
          ) : (
            <button
              type="button"
              onClick={() => onSave(skill)}
              disabled={skill.saving}
              aria-busy={skill.saving || undefined}
              className="flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-inverse px-3.5 text-[13px] font-medium text-on-inverse transition-[opacity,transform] duration-150 hover:opacity-85 active:scale-[0.97] disabled:pointer-events-none"
            >
              {skill.saving && <Spinner tone="inverse" className="size-3.5" />}
              {skill.status === "update" ? "Update skill" : "Save skill"}
            </button>
          )
        )}
      </div>
      {!skill.streaming && (
        <div className="border-t border-line px-4 pb-2 pt-3.5">
          <p className="text-pretty text-[13.5px] leading-relaxed text-muted">{skill.description}</p>
          <div className="relative mt-3">
            <pre
              className={cx(
                "whitespace-pre-wrap font-mono text-[12.5px] leading-relaxed text-fg/90 [overflow-wrap:anywhere]",
                long && !expanded && "max-h-36 overflow-hidden",
              )}
            >
              {skill.content}
            </pre>
            {long && !expanded && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-elevated"
              />
            )}
          </div>
          {long ? (
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((open) => !open)}
              className="mt-1 h-8 cursor-pointer text-[13px] font-medium text-muted transition-colors duration-150 hover:text-fg"
            >
              {expanded ? "Show less" : "Show all"}
            </button>
          ) : (
            <div className="h-1.5" />
          )}
        </div>
      )}
    </div>
  );
}

function Caret() {
  return (
    <span
      aria-hidden="true"
      className="ml-0.5 inline-block h-[1.05em] w-[2px] translate-y-[3px] bg-fg [animation:caret_1s_steps(1)_infinite]"
    />
  );
}

export function AssistantMessage({
  message,
  isLast,
  enter = true,
  onRetry,
  onBranch,
  branching,
  onVariant,
  onOpenArtifact,
  onDownloadArtifact,
  onSaveArtifact,
  onSaveSkill,
}: {
  message: AssistantMessageData;
  isLast?: boolean;
  enter?: boolean;
  onRetry?: () => void;
  onBranch?: () => void;
  branching?: boolean;
  onVariant?: (dir: -1 | 1) => void;
  onOpenArtifact?: (a: ArtifactData) => void;
  onDownloadArtifact?: (a: ArtifactData) => void;
  onSaveArtifact?: (a: ArtifactData) => void;
  onSaveSkill?: (s: SkillDraftData) => void;
}): React.JSX.Element {
  const reduce = useReducedMotion();
  const busy = message.streaming;
  const text = busy ? withoutUnfinishedLink(message.text) : message.text;
  const sources = React.useMemo(() => sourcesOf(message.steps ?? []), [message.steps]);
  const pages = message.pages ?? [];
  const [menuOpen, setMenuOpen] = React.useState(false);

  return (
    <motion.div
      initial={enter && (reduce ? { opacity: 0 } : { opacity: 0, y: 10 })}
      animate={{ opacity: 1, y: 0 }}
      transition={spring}
      tabIndex={-1}
      className="group/msg flex gap-4 outline-none"
    >
      <LogoMark className="mt-[3px] size-5 shrink-0" />

      <div className="min-w-0 flex-1">
        {message.preparation ? (
          <Preparation segments={message.preparation} sources={sources} status={busy ? message.status : null} />
        ) : (
          <Processing steps={message.steps ?? []} status={busy ? message.status : null} />
        )}

        {message.decryptionFailed ? <Undecryptable /> : (
          <div
            data-answer
            className={cx(
              "text-[0.9375rem] leading-[1.75] [overflow-wrap:anywhere]",
              busy && text && "stream-caret",
            )}
          >
            {text ? <Markdown sources={sources} streaming={busy}>{text}</Markdown> : busy && !message.status && <Caret />}
          </div>
        )}

        {pages.length > 0 && (
          <div className="my-5 flex flex-col gap-2">
            {pages.map((p) => <PageCard key={p.url} url={p.url} card={p.card} />)}
          </div>
        )}

        {message.artifacts?.map((artifact) => (
          <ArtifactCard
            key={artifact.id}
            artifact={artifact}
            onOpen={onOpenArtifact}
            onDownload={onDownloadArtifact}
            onSave={onSaveArtifact}
          />
        ))}

        {message.skills?.map((s) => <SkillCard key={s.id} skill={s} onSave={onSaveSkill} />)}

        {message.error && (
          <div className="mt-4 flex items-center justify-between gap-4 rounded-2xl border border-danger/40 bg-danger/[0.06] py-2.5 pl-4 pr-2 text-[13.5px]">
            <p className="flex items-center gap-2">
              <AlertCircle className="size-3.5 text-danger" />
              {message.error}
            </p>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="h-8 shrink-0 cursor-pointer rounded-full px-3 font-medium transition-colors duration-150 hover:bg-danger/10"
              >
                {message.retryLabel ?? "Try again"}
              </button>
            )}
          </div>
        )}

        {!busy && (
          <div
            className={cx(
              "-ml-2 mt-3 flex flex-wrap items-center gap-0.5 transition-opacity duration-150 pointer-coarse:-ml-3 pointer-coarse:mt-2 pointer-coarse:gap-0",
              isLast || menuOpen || branching
                ? "opacity-100"
                : shownOnDemand,
            )}
          >
            {!message.decryptionFailed && <CopyButton text={message.copyText ?? message.text} />}
            {onRetry && !message.error && (
              <ActionButton label="Retry" onClick={onRetry}>
                <RotateCcw className="size-3.5" />
              </ActionButton>
            )}
            {onBranch && !message.error && (
              <Menu
                label="More actions"
                items={[{ label: "Branch chat from here", icon: <GitBranch />, onSelect: onBranch }]}
                placement="bottom-start"
                sheetTitle="More actions"
                onOpenChange={setMenuOpen}
              >
                {({ open, triggerProps }) => (
                  <button
                    {...triggerProps}
                    aria-label="More actions"
                    title="More actions"
                    className={cx(actionButton, open && "bg-surface text-fg")}
                  >
                    {branching ? <Spinner className="size-3.5" /> : <Ellipsis className="size-3.5" />}
                  </button>
                )}
              </Menu>
            )}
            <VariantSwitch of="answer" variant={message.variant} onVariant={onVariant} />
            {(message.model || message.stopped) && (
              <span className="ml-2 font-mono text-[11.5px] text-muted">
                {[message.model, message.stopped ? "You stopped this answer." : undefined]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            )}
          </div>
        )}
      </div>
    </motion.div>
  );
}
