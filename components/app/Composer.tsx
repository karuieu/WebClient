"use client";

import * as React from "react";
import { AnimatePresence, motion } from "motion/react";
import Image from "next/image";
import { Switch } from "@/components/kit/Controls";
import {
  ArrowUp,
  BookOpen,
  Camera,
  ChevronRight,
  FileText,
  Folder,
  FolderInput,
  Globe,
  ImageIcon,
  Layers,
  Paperclip,
  Pencil,
  Plus,
  X,
} from "@/components/kit/icons";
import { Menu, type MenuItem } from "@/components/kit/Menu";
import { Sheet } from "@/components/kit/Sheet";
import { Spinner } from "@/components/kit/Spinner";
import { useMediaQuery } from "@/components/kit/useMounted";
import { cx } from "@/lib/ui/cx";
import { AttachmentViewer, FileTile, type ViewerAttachment } from "@/components/app/chat/AttachmentViewer";
import { ModelPicker } from "@/components/app/ModelPicker";
import {
  ARTIFACT_KINDS,
  artifactMentionKey,
  type ComposerArtifacts,
  type ComposerCommand,
  ComposerCommands,
  type ComposerSkill,
  type ComposerSkills,
} from "@/components/app/ComposerCommands";
import { skillCommandName } from "@/lib/messages/skillInvocation";
import { composerCodeBlocks, composerHasText } from "@/lib/ui/composerCode";
import {
  ComposerInput,
  type ComposerInputHandle,
  type ComposerToken,
  type TokenItem,
} from "@/components/app/ComposerInput";
import type { CopiedMention } from "@/components/app/mentionClipboard";

export type ComposerAttachment =
  & { id: string }
  & ({ kind: "image"; name: string; src: string } | Extract<ViewerAttachment, { kind: "file" }>);

const spring = { type: "spring", bounce: 0, duration: 0.35 } as const;

const addButtonClass = (open: boolean): string =>
  cx(
    "grid size-11 cursor-pointer place-items-center rounded-full transition-[background-color,color,transform] duration-150 hover:bg-surface hover:text-fg active:scale-[0.94] sm:size-9 pointer-fine:size-9",
    open ? "bg-surface text-fg" : "text-muted",
  );

function AddIcon({ open }: { open: boolean }) {
  return (
    <Plus
      className={cx("size-[18px] transition-transform duration-300 ease-out-soft", open && "rotate-45")}
    />
  );
}

interface ChipProps {
  icon: React.ReactNode;
  label: string;
  undo: string;
  onClick: () => void;
}

function Chip({ icon, label, undo, onClick }: ChipProps) {
  return (
    <motion.button
      layout
      type="button"
      onClick={onClick}
      aria-label={`${undo} ${label}`}
      title={label}
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.12 } }}
      transition={spring}
      className="group/chip flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-surface-2 pl-3 pr-2.5 text-[13px] tracking-[-0.01em] text-fg ring-1 ring-inset ring-line-strong active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg sm:h-9 pointer-fine:h-9"
    >
      {icon}
      <span className="max-w-[10rem] truncate">{label}</span>
      <X className="size-3 text-muted transition-colors duration-150 group-hover/chip:text-fg" />
    </motion.button>
  );
}

interface SheetRowProps {
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
}

function SheetRow({ icon, label, children }: SheetRowProps) {
  return (
    <>
      <span className="text-muted">{icon}</span>
      <span className="flex-1 text-[15px] font-medium tracking-[-0.01em]">{label}</span>
      {children}
    </>
  );
}

export interface ComposerToggle {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  on: boolean;
  onToggle: () => void;
}

interface ComposerProps {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  sending?: boolean;
  onStop?: () => void;
  placeholder?: string;
  attachments?: ComposerAttachment[];
  accept?: string;
  imageAccept?: string;
  fileAccept?: string;
  imagesEnabled?: boolean;
  attachNote?: string;
  onAttach?: (files: File[]) => void;
  onRemoveAttachment?: (id: string) => void;
  webSearch?: { on: boolean; onToggle: () => void };
  memory?: { on: boolean; onToggle: () => void };
  toggles?: ComposerToggle[];
  project?: { name: string | null; onPick: () => void; onClear?: () => void };
  model?: React.ComponentProps<typeof ModelPicker>;
  quote?: string | null;
  onClearQuote?: () => void;
  editing?: { id: string; inNewChat: boolean; onCancel: () => void };
  onPaste?: (e: React.ClipboardEvent<HTMLElement>) => void;
  autoFocus?: boolean;
  skills?: ComposerSkills;
  artifacts?: ComposerArtifacts;
}

export function Composer({
  value,
  onChange,
  onSubmit,
  sending,
  onStop,
  placeholder = "Ask anything, privately…",
  attachments = [],
  accept,
  imageAccept = "image/*",
  fileAccept,
  imagesEnabled = true,
  attachNote,
  onAttach,
  onRemoveAttachment,
  webSearch,
  memory,
  toggles = [],
  project,
  model,
  quote,
  onClearQuote,
  editing,
  onPaste,
  autoFocus,
  skills,
  artifacts,
}: ComposerProps): React.JSX.Element {
  const inputRef = React.useRef<ComposerInputHandle>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const cameraRef = React.useRef<HTMLInputElement>(null);
  const photosRef = React.useRef<HTMLInputElement>(null);
  const docsRef = React.useRef<HTMLInputElement>(null);

  const mobile = useMediaQuery("(max-width: 639px)");
  const [addOpen, setAddOpen] = React.useState(false);
  const [previewed, setPreviewed] = React.useState<number | null>(null);
  const commandListId = React.useId();
  const [caret, setCaret] = React.useState(value.length);
  const [commandDismissed, setCommandDismissed] = React.useState(false);
  const [fieldFocused, setFieldFocused] = React.useState(false);
  const [commandNav, setCommandNav] = React.useState({ key: "", index: 0 });

  const tokens: ComposerToken[] = [
    ...(skills?.selected ? [{ kind: "skill" as const, ...skills.selected }] : []),
    ...(artifacts?.selected.map((selected) => ({ kind: "artifact" as const, ...selected })) ?? []),
  ].sort((a, b) => a.at - b.at);
  const focusInput = React.useCallback((at?: number) => {
    inputRef.current?.focus(at);
  }, []);

  const editingId = editing?.id;
  React.useEffect(() => {
    if (editingId) focusInput();
  }, [editingId, focusInput]);

  const codeBlocks = composerCodeBlocks(value);
  const caretInCode = codeBlocks.some(({ bodyStart, bodyEnd }) => caret >= bodyStart && caret <= bodyEnd);
  const beforeCaret = value.slice(0, caret);
  const triggers = caretInCode ? [] : [...beforeCaret.matchAll(/(?:^|\s)([\/@])/g)];
  const trigger = triggers.findLast((match) => match[1] === "@" ? !!artifacts : !!(skills || onAttach));
  const start = trigger ? trigger.index + trigger[0].length - 1 : caret;
  const rawQuery = beforeCaret.slice(start + 1);
  const isArtifact = trigger?.[1] === "@";
  const command = trigger && !rawQuery.includes("\n") && (isArtifact || !rawQuery.includes("/"));
  const commandKey = `${start}:${trigger?.[1] ?? ""}${rawQuery}`;
  const skillsOnly = /^skill(?:[ \t]|$)/i.test(rawQuery);
  const commandQuery = !isArtifact && skillsOnly ? rawQuery.replace(/^skill[ \t]*/i, "") : rawQuery;
  const pendingCommand = !!command && !commandDismissed;
  const commandOpen = pendingCommand && fieldFocused && !sending;
  const catalog = isArtifact ? artifacts?.catalog : skills?.catalog;
  const onOpenArtifacts = artifacts?.onOpen;

  React.useEffect(() => {
    if (commandOpen && isArtifact) onOpenArtifacts?.();
  }, [commandOpen, isArtifact, onOpenArtifacts]);

  const moveCommand = (index: number) => setCommandNav({ key: commandKey, index });
  const openSkills = () => {
    inputRef.current?.replaceText(
      value.length,
      value.length,
      value || skills?.selected ? "\n/skill " : "/skill ",
    );
    setCommandDismissed(false);
    setAddOpen(false);
  };
  const consumeCommand = () => {
    if (!command) return;
    inputRef.current?.replaceText(start, caret, "");
  };
  const selectSkill = (skill: ComposerSkill) => {
    if (!command) return;
    inputRef.current?.insertToken({ kind: "skill", skill }, start, caret);
  };
  const resolveMention = (mention: CopiedMention): TokenItem | null => {
    if (mention.kind === "artifact") {
      const { chatId, path, title, type } = mention;
      return artifacts ? { kind: "artifact", artifact: { chatId, path, title, type } } : null;
    }
    const skill = skills?.catalog.status === "ready"
      ? skills.catalog.items.find((item) => item.id === mention.id && item.source === mention.source)
      : undefined;
    return skill ? { kind: "skill", skill } : null;
  };
  const retryCommands = () => {
    if (catalog?.status !== "error") return;
    catalog.onRetry();
    focusInput();
  };
  const commands: ComposerCommand[] = [];

  if (isArtifact && artifacts?.catalog.status === "ready") {
    const selected = new Set(artifacts.selected.map(({ artifact }) => artifactMentionKey(artifact)));
    for (const artifact of artifacts.catalog.items) {
      const id = artifactMentionKey(artifact);
      const { icon: Icon, label, color } = ARTIFACT_KINDS[artifact.type];
      commands.push({
        id,
        name: artifact.title,
        description: [label, artifact.detail].filter(Boolean).join(" · "),
        icon: <Icon className={color} />,
        selected: selected.has(id),
        onSelect: () => {
          if (selected.has(id)) consumeCommand();
          else if (command) inputRef.current?.insertToken({ kind: "artifact", artifact }, start, caret);
        },
      });
    }
  }

  if (!isArtifact && onAttach && !skillsOnly) {
    commands.push({
      id: "files",
      name: "Add files",
      description: "Attach files to this message.",
      icon: <Paperclip />,
      onSelect: () => {
        consumeCommand();
        fileRef.current?.click();
      },
    });
  }

  if (!isArtifact && skills?.catalog.status === "ready") {
    commands.push(...skills.catalog.items.map((skill) => ({
      id: `skill:${skill.id}`,
      name: skill.name,
      description: skill.description,
      icon: <BookOpen />,
      selected: skills.selected?.skill.id === skill.id,
      onSelect: () => selectSkill(skill),
    })));
  }

  const query = commandQuery.trim().toLowerCase();
  const matchingCommands = commands.filter((item) =>
    item.name.toLowerCase().includes(query) ||
    (!isArtifact && skillCommandName(item.name).slice(1).includes(query))
  );
  const activeCommand = matchingCommands.length
    ? Math.min(commandNav.key === commandKey ? commandNav.index : 0, matchingCommands.length - 1)
    : -1;

  const projectLabel = project?.name && !project.onClear ? "Move to project" : "Add to project";
  const adds: MenuItem[] = [];
  if (onAttach) {
    adds.push({
      label: imagesEnabled ? "Add photos & files" : "Add files",
      icon: <Paperclip />,
      onSelect: () => fileRef.current?.click(),
    });
  }
  if (project) adds.push({ label: projectLabel, icon: <FolderInput />, onSelect: project.onPick });
  if (skills) adds.push({ label: "Use a skill", icon: <BookOpen />, onSelect: openSkills });

  const toggleItems: MenuItem[] = [];
  if (webSearch) {
    toggleItems.push({
      label: "Web search",
      icon: <Globe />,
      checked: webSearch.on,
      onSelect: webSearch.onToggle,
    });
  }
  if (memory) {
    toggleItems.push({ label: "Use memory", icon: <Layers />, checked: memory.on, onSelect: memory.onToggle });
  }
  for (const { label, icon: Icon, on, onToggle } of toggles) {
    toggleItems.push({ label, icon: <Icon />, checked: on, onSelect: onToggle });
  }

  const addItems: MenuItem[] = [
    ...adds,
    ...(adds.length && toggleItems.length ? [{ type: "separator" as const }] : []),
    ...toggleItems,
  ];
  const attachActions = onAttach
    ? [
      { label: "Camera", icon: <Camera className="size-6" />, ref: cameraRef, show: imagesEnabled },
      { label: "Photos", icon: <ImageIcon className="size-6" />, ref: photosRef, show: imagesEnabled },
      { label: "Files", icon: <FileText className="size-6" />, ref: docsRef, show: true },
    ].filter((action) => action.show)
    : [];

  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length) onAttach?.(files);
    e.target.value = "";
    setAddOpen(false);
  };
  const canSend = !sending && !pendingCommand && !skills?.error && (
    composerHasText(value, codeBlocks) || !!skills?.selected || attachments.length > 0 ||
    !!artifacts?.selected.length
  );

  const submit = () => {
    if (canSend) onSubmit();
  };
  const inputKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (commandOpen) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (matchingCommands.length) {
          const step = event.key === "ArrowDown" ? 1 : -1;
          const next = (activeCommand + step + matchingCommands.length) % matchingCommands.length;
          moveCommand(next);
        }
        return;
      }
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        matchingCommands[activeCommand]?.onSelect();
        return;
      }
      if (event.key === "Tab" && !event.shiftKey && activeCommand >= 0) {
        event.preventDefault();
        matchingCommands[activeCommand].onSelect();
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey && !caretInCode) {
      event.preventDefault();
      submit();
    } else if (event.key === "Escape" && editing && !commandOpen) {
      event.preventDefault();
      editing.onCancel();
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) focusInput();
      }}
      className="@container relative rounded-[22px] border border-line-strong bg-elevated shadow-soft transition-[border-color] duration-200 focus-within:border-fg"
    >
      <AnimatePresence initial={false}>
        {editing && (
          <motion.div
            key="editing"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={spring}
            className="overflow-hidden"
          >
            <div className="flex items-center gap-2 pl-4 pr-3 pt-3 text-[13px] text-muted">
              <Pencil className="size-3.5" />
              <p className="min-w-0 flex-1 truncate">
                {editing.inNewChat ? "Editing · continues in a new chat" : "Editing"}
              </p>
              <button
                type="button"
                onClick={editing.onCancel}
                disabled={sending}
                aria-label="Cancel editing"
                title="Cancel editing"
                className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-full transition-colors duration-150 hover:bg-surface-2 hover:text-fg disabled:pointer-events-none"
              >
                <X className="size-3" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence initial={false}>
        {quote && (
          <motion.div
            key="quote"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={spring}
            className="overflow-hidden"
          >
            <div className="mx-3 mt-3 flex items-start gap-3 rounded-xl bg-surface py-2.5 pl-3.5 pr-2">
              <span aria-hidden="true" className="mt-0.5 w-0.5 self-stretch rounded-full bg-line-strong" />
              <p className="line-clamp-2 min-w-0 flex-1 text-[13.5px] leading-relaxed text-muted">{quote}</p>
              {onClearQuote && (
                <button
                  type="button"
                  onClick={onClearQuote}
                  aria-label="Remove quote"
                  className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-full text-muted transition-colors duration-150 hover:bg-surface-2 hover:text-fg"
                >
                  <X className="size-3" />
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence initial={false}>
        {attachments.length > 0 && (
          <motion.div
            key="attachments"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={spring}
            className="overflow-hidden"
          >
            <ul className="flex flex-wrap gap-2 px-3 pt-3">
              <AnimatePresence initial={false} mode="popLayout">
                {attachments.map((attachment, index) => (
                  <motion.li
                    key={attachment.id}
                    layout
                    initial={{ opacity: 0, scale: 0.92 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.92, transition: { duration: 0.12 } }}
                    transition={spring}
                    className="group/att relative"
                  >
                    <button
                      type="button"
                      onClick={() => setPreviewed(index)}
                      aria-label={`Preview ${attachment.name}`}
                      className="block cursor-pointer rounded-xl transition-[filter] duration-150 hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg"
                    >
                      {attachment.kind === "image" ? (
                        <Image
                          unoptimized
                          loading="eager"
                          src={attachment.src}
                          alt=""
                          width={64}
                          height={64}
                          className="size-16 rounded-xl border border-line object-cover"
                        />
                      ) : (
                        <FileTile name={attachment.name} content={attachment.content} small />
                      )}
                    </button>
                    {onRemoveAttachment && (
                      <button
                        type="button"
                        onClick={() => onRemoveAttachment(attachment.id)}
                        aria-label={`Remove ${attachment.name}`}
                        className="absolute -right-1.5 -top-1.5 grid size-6 cursor-pointer place-items-center rounded-full border border-line bg-elevated text-muted shadow-soft transition-[opacity,color,transform] duration-150 hover:text-fg active:scale-90 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/att:opacity-100 [@media(hover:hover)]:focus-visible:opacity-100"
                      >
                        <X className="size-3" />
                      </button>
                    )}
                  </motion.li>
                ))}
              </AnimatePresence>
            </ul>
          </motion.div>
        )}
      </AnimatePresence>

      {skills?.error && (
        <p
          id={`${commandListId}-error`}
          role="alert"
          className="px-5 pt-3 text-[14px] leading-relaxed text-danger"
        >
          {skills.error}
        </p>
      )}

      <div
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFieldFocused(false);
        }}
        onKeyDown={(event) => {
          if (commandOpen && event.key === "Escape" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.stopPropagation();
            setCommandDismissed(true);
            focusInput();
          }
        }}
      >
        {commandOpen && (
          <ComposerCommands
            id={commandListId}
            catalog={catalog}
            items={matchingCommands}
            query={commandQuery}
            active={activeCommand}
            onActive={moveCommand}
            onRetry={retryCommands}
            artifacts={isArtifact}
          />
        )}
        <label htmlFor="composer-input" className="sr-only">
          Message
        </label>
        <ComposerInput
          ref={inputRef}
          value={value}
          tokens={tokens}
          onChange={(text, next) => {
            setCommandDismissed(false);
            onChange(text);
            const skill = next.find((token) => token.kind === "skill");
            skills?.onSelect(skill ? { skill: skill.skill, at: skill.at } : null);
            artifacts?.onChange(
              next.flatMap((token) =>
                token.kind === "artifact" ? [{ artifact: token.artifact, at: token.at }] : []
              ),
            );
          }}
          onCaretChange={setCaret}
          onFocus={() => setFieldFocused(true)}
          onKeyDown={inputKeyDown}
          onPaste={onPaste}
          resolveMention={resolveMention}
          autoFocus={autoFocus}
          placeholder={placeholder}
          aria-label="Message"
          aria-autocomplete={onAttach || skills || artifacts ? "list" : undefined}
          aria-haspopup={onAttach || skills || artifacts ? "listbox" : undefined}
          aria-controls={commandOpen ? commandListId : undefined}
          aria-activedescendant={commandOpen && activeCommand >= 0
            ? `${commandListId}-${activeCommand}`
            : undefined}
          aria-describedby={skills?.error ? `${commandListId}-error` : undefined}
        />
      </div>

      <div className="flex items-center gap-1 px-2.5 pb-2.5">
        {onAttach && (
          <>
            <input ref={fileRef} type="file" multiple accept={accept} className="hidden" onChange={pick} />
            <input
              ref={cameraRef}
              type="file"
              accept={imageAccept}
              capture="environment"
              className="hidden"
              onChange={pick}
            />
            <input
              ref={photosRef}
              type="file"
              multiple
              accept={imageAccept}
              className="hidden"
              onChange={pick}
            />
            <input
              ref={docsRef}
              type="file"
              multiple
              accept={fileAccept}
              className="hidden"
              onChange={pick}
            />
          </>
        )}

        {addItems.length > 0 &&
          (mobile ? (
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              aria-label="Add"
              aria-haspopup="dialog"
              className={addButtonClass(addOpen)}
            >
              <AddIcon open={addOpen} />
            </button>
          ) : (
            <Menu label="Add" items={addItems} placement="top-start" panelClassName="w-[224px]">
              {({ open, triggerProps }) => (
                <button {...triggerProps} aria-label="Add" className={addButtonClass(open)}>
                  <AddIcon open={open} />
                </button>
              )}
            </Menu>
          ))}

        <Sheet open={addOpen && mobile} onClose={() => setAddOpen(false)} title="Add">
          {onAttach && (
            <div className="grid grid-cols-3 gap-2.5 px-4 pt-3">
              {attachActions.map((action) => (
                <button
                  key={action.label}
                  type="button"
                  onClick={() => action.ref.current?.click()}
                  className="flex aspect-[5/4] cursor-pointer flex-col items-center justify-center gap-2.5 rounded-2xl bg-surface text-[13.5px] font-medium tracking-[-0.01em] transition-[background-color,transform] duration-150 active:scale-[0.96] active:bg-surface-2"
                >
                  <span className="text-muted">{action.icon}</span>
                  {action.label}
                </button>
              ))}
            </div>
          )}
          {onAttach && attachNote && (
            <p className="px-5 pt-3 text-center font-mono text-[11px] text-muted">{attachNote}</p>
          )}
          {(toggleItems.length > 0 || project || skills) && (
            <div className="mx-4 mt-4 divide-y divide-line overflow-hidden rounded-2xl bg-surface">
              {skills && (
                <button
                  type="button"
                  onClick={openSkills}
                  className="flex h-14 w-full cursor-pointer items-center gap-3 pl-4 pr-3 text-left transition-colors duration-150 active:bg-surface-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-fg"
                >
                  <SheetRow icon={<BookOpen className="size-5" />} label="Use a skill">
                    <ChevronRight className="size-4 text-muted" />
                  </SheetRow>
                </button>
              )}
              {webSearch && (
                <label className="flex h-14 cursor-pointer items-center gap-3 pl-4 pr-3">
                  <SheetRow icon={<Globe className="size-5" />} label="Web search">
                    <Switch checked={webSearch.on} onChange={webSearch.onToggle} label="Web search" />
                  </SheetRow>
                </label>
              )}
              {memory && (
                <label className="flex h-14 cursor-pointer items-center gap-3 pl-4 pr-3">
                  <SheetRow icon={<Layers className="size-5" />} label="Use memory">
                    <Switch checked={memory.on} onChange={memory.onToggle} label="Use memory" />
                  </SheetRow>
                </label>
              )}
              {toggles.map(({ label, icon: Icon, on, onToggle }) => (
                <label key={label} className="flex h-14 cursor-pointer items-center gap-3 pl-4 pr-3">
                  <SheetRow icon={<Icon className="size-5" />} label={label}>
                    <Switch checked={on} onChange={onToggle} label={label} />
                  </SheetRow>
                </label>
              ))}
              {project && (
                <button
                  type="button"
                  onClick={() => {
                    setAddOpen(false);
                    project.onPick();
                  }}
                  className="flex h-14 w-full cursor-pointer items-center gap-3 pl-4 pr-3 text-left transition-colors duration-150 active:bg-surface-2"
                >
                  <SheetRow icon={<FolderInput className="size-5" />} label={projectLabel}>
                    {project.name && (
                      <span className="max-w-[8rem] truncate text-[14px] text-muted">{project.name}</span>
                    )}
                    <ChevronRight className="size-4 text-muted" />
                  </SheetRow>
                </button>
              )}
            </div>
          )}
        </Sheet>

        <div className="-my-1 flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-1 [scrollbar-width:none]">
          <AnimatePresence initial={false} mode="popLayout">
            {project?.name && project.onClear && (
              <Chip
                key="project"
                icon={<Folder className="size-[15px]" />}
                label={project.name}
                undo="Remove project"
                onClick={project.onClear}
              />
            )}
          </AnimatePresence>
        </div>

        <div className="ml-auto flex min-w-0 items-center gap-1">
          {model && <ModelPicker {...model} />}
          {/* Separate keys: a reused <button> turns type="submit" mid-click on Stop and sends the draft. */}
          {sending && onStop ? (
            <button
              key="stop"
              type="button"
              onClick={onStop}
              aria-label="Stop"
              className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full bg-inverse text-on-inverse transition-[background-color,color,transform] duration-200 active:scale-[0.92] sm:size-9 pointer-fine:size-9"
            >
              <X className="size-4" />
            </button>
          ) : (
            <button
              key="send"
              type="submit"
              disabled={!canSend && !sending}
              aria-label={sending ? "Sending" : "Send message"}
              className={cx(
                "grid size-11 shrink-0 cursor-pointer place-items-center rounded-full transition-[background-color,color,transform] duration-200 active:scale-[0.92] disabled:cursor-default sm:size-9 pointer-fine:size-9",
                canSend || sending ? "bg-inverse text-on-inverse" : "bg-surface-2 text-subtle",
              )}
            >
              {sending ? <Spinner inverse className="size-3.5" /> : <ArrowUp className="size-4" />}
            </button>
          )}
        </div>
      </div>
      <AttachmentViewer
        attachments={attachments}
        index={previewed}
        onIndexChange={setPreviewed}
        onClose={() => setPreviewed(null)}
      />
    </form>
  );
}
