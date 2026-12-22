"use client";

import * as React from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeft,
  ChevronRight,
  Ellipsis,
  Expand,
  FileBraces,
  FileCode,
  FileText,
  Folder,
  FolderInput,
  FolderMinus,
  Layers,
  NotebookText,
  PanelRight,
  Pencil,
  Plus,
  Presentation,
  Printer,
  RotateCcw,
  Shrink,
  Star,
  Trash,
  X,
} from "@/components/kit/icons";
import { Menu, type MenuItem } from "@/components/kit/Menu";
import { Segmented } from "@/components/kit/Segmented";
import { Spinner } from "@/components/kit/Spinner";
import { useNarrow, useNow } from "@/components/kit/useMounted";
import { Tooltip } from "@/components/kit/Tooltip";
import {
  type ArtifactType,
  artifactTypeOf,
  codeLanguageOf,
  pageNonce,
  runningPage,
  runsScript,
  toDocument,
} from "@/lib/artifacts/artifacts";
import { cx } from "@/lib/ui/cx";
import { formatBytes } from "@/lib/ui/formatBytes";
import { exactStamp, groupOf, stamp } from "@/components/app/ChatsView";
import { DocumentPaper, SlideDeck } from "@/components/app/chat/ArtifactPanel";
import { RunningSite } from "@/components/app/chat/RunningSite";
import { ShellContext } from "@/components/app/AppShell";
import { DropOverlay } from "@/components/app/DropOverlay";
import { NumberedTextArea } from "@/components/app/NumberedTextArea";
import {
  type FileVersionsProps,
  versionMenuItems,
  VersionPaper,
  VersionPicker,
} from "@/components/app/project/FileVersions";
import {
  AddButtons,
  type LibraryFile,
  type LibraryMemoryFile,
  type LibraryUsage,
  UsageMeter,
} from "@/components/app/project/Library";
import type { YouMode } from "@/components/app/project/ProjectSettings";

export type PanelChat = { id: string; title: string; brief?: string; starred: boolean; updatedAt: string };
export type PanelView = "chats" | "library";

export type OpenLibraryItem =
  | {
    kind: "file";
    file: LibraryFile;
    content: string | null;
    error?: string | null;
    revision?: number;
  }
  | { kind: "memory"; file: LibraryMemoryFile };

export type ProjectPanelProps = {
  error?: { message: string; onRetry: () => void } | null;
  view: PanelView;
  onView: (v: PanelView) => void;
  chats: PanelChat[] | null;
  activeChatId?: string | null;
  newChatHref: string;
  chatHref: (id: string) => string;
  chatActions: {
    onStar: (c: PanelChat) => void;
    onRename: (c: PanelChat, title: string) => void;
    onRemove: (c: PanelChat) => void;
    onDelete: (c: PanelChat) => void;
    onAddExisting: () => void;
  };
  library: {
    memory: LibraryMemoryFile[] | null;
    memoryOn: boolean;
    you: YouMode;
    files: LibraryFile[] | null;
    usage: LibraryUsage | null;
    uploading?: { done: number; total: number } | null;
    open: OpenLibraryItem | null;
    saving?: boolean;
    onOpenMemoryFile: (f: LibraryMemoryFile) => void;
    onAddMemoryFile: (name: string) => void;
    onSaveMemoryFile: (id: string, patch: { name: string; description: string; content: string }) => void;
    onDeleteMemoryFile: (f: LibraryMemoryFile) => void;
    onMemorySettings: () => void;
    onOpenFile: (f: LibraryFile) => void;
    onSaveFile: (id: string, content: string) => void;
    versions?: FileVersionsProps;
    onRetryOpen: () => void;
    onCloseItem: () => void;

    onDeleteFiles: (ids: string[], label: string) => void;
    onAddFiles: (files: File[]) => void;
    onAddFolder: (files: File[]) => void;
    onDropData?: (data: DataTransfer) => void;
  };
};

type Internal = ProjectPanelProps & {
  variant: "docked" | "drawer";
  width?: number;
  expanded?: boolean;
  onToggleExpand?: () => void;
  onClose: () => void;
  onNavigate?: () => void;
};

const spring = { type: "spring", bounce: 0, duration: 0.35 } as const;

function ActivePill({ id }: { id: string }) {
  return (
    <motion.span
      layoutId={id}
      transition={spring}
      className="absolute inset-0 rounded-xl bg-elevated shadow-soft ring-1 ring-line"
    />
  );
}

function RowMenu({ label, items, className }: { label: string; items: MenuItem[]; className?: string }) {
  return (
    <Menu label={label} items={items} className={cx("absolute right-1", className)}>
      {({ open, triggerProps }) => (
        <button
          {...triggerProps}
          aria-label={label}
          className={cx(
            "grid size-7 cursor-pointer place-items-center rounded-lg text-muted transition-[opacity,background-color,color] duration-150 hover:bg-surface-2 hover:text-fg",
            open
              ? "bg-surface-2 text-fg opacity-100"
              : "[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-focus-within/row:opacity-100 [@media(hover:hover)]:group-hover/row:opacity-100",
          )}
        >
          <Ellipsis />
        </button>
      )}
    </Menu>
  );
}

function chatMenuItems(
  chat: PanelChat,
  actions: ProjectPanelProps["chatActions"],
  onEdit: () => void,
): MenuItem[] {
  return [
    {
      label: chat.starred ? "Unstar" : "Star",
      icon: <Star filled={chat.starred} className="size-3.5" />,
      onSelect: () => actions.onStar(chat),
    },
    {
      label: "Rename",
      icon: <Pencil className="size-3.5" />,
      onSelect: onEdit,
    },
    {
      label: "Remove from project",
      icon: <FolderMinus className="size-3.5" />,
      onSelect: () => actions.onRemove(chat),
    },
    { type: "separator" },
    {
      label: "Delete",
      icon: <Trash className="size-3.5" />,
      danger: true,
      onSelect: () => actions.onDelete(chat),
    },
  ];
}

interface ChatItemProps {
  chat: PanelChat;
  active: boolean;
  p: Internal;
  now: Date | null;
}

function ChatItem({ chat, active, p, now }: ChatItemProps) {
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(chat.title);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  const openRename = () => {
    setDraft(chat.title);
    setEditing(true);
  };
  const items = chatMenuItems(chat, p.chatActions, openRename);

  const commit = () => {
    const title = draft.trim();
    setEditing(false);
    if (title && title !== chat.title) p.chatActions.onRename(chat, title);
    else setDraft(chat.title);
  };

  if (editing) {
    return (
      <li className="rounded-xl bg-elevated px-3 py-2 ring-1 ring-line-strong">
        <input
          ref={inputRef}
          data-focus="within"
          aria-label="Chat title"
          value={draft}
          maxLength={120}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") {
              setDraft(chat.title);
              setEditing(false);
            }
          }}
          className="h-6 w-full bg-transparent text-[13.5px] tracking-[-0.01em] outline-none"
        />
      </li>
    );
  }

  return (
    <li className="group/row relative">
      <Link
        href={p.chatHref(chat.id)}
        onClick={p.onNavigate}
        aria-current={active ? "page" : undefined}
        className={cx(
          "relative block rounded-xl py-2.5 pl-3 pr-9 transition-colors duration-150",
          active ? "text-fg" : "text-muted hover:bg-surface-2/70 hover:text-fg",
        )}
      >
        {active && <ActivePill id={`project-panel-active-${p.variant}`} />}
        <span className="relative flex items-center gap-1.5">
          {chat.starred && <Star filled className="size-3 shrink-0" />}
          <span
            className={cx(
              "min-w-0 flex-1 truncate text-[13.5px] tracking-[-0.01em]",
              active ? "text-fg" : "text-fg/90",
            )}
          >
            {chat.title}
          </span>
        </span>
        {chat.brief && (
          <span className="relative mt-0.5 line-clamp-2 text-[12.5px] leading-snug text-muted">
            {chat.brief}
          </span>
        )}
        <span className="relative mt-1 block font-mono text-[11px] text-muted">
          {now ? stamp(chat.updatedAt, now) : " "}
        </span>
      </Link>
      <RowMenu label={`Actions for ${chat.title}`} items={items} className="top-2" />
    </li>
  );
}

interface ChatsContentProps {
  chats: PanelChat[] | null;
  groups: [string, PanelChat[]][];
  p: Internal;
  now: Date | null;
}

function ChatsContent({ chats, groups, p, now }: ChatsContentProps): React.JSX.Element {
  if (chats === null) {
    return (
      <ul aria-label="Loading chats" className="flex flex-col gap-3 px-3 pt-1">
        {[70, 85, 60, 78].map((w, i) => (
          <li key={i} className="flex flex-col gap-1.5">
            <span className="h-2.5 animate-pulse rounded-full bg-surface-2" style={{ width: `${w}%` }} />
            <span
              className="h-2 animate-pulse rounded-full bg-surface-2/70"
              style={{ width: `${w - 25}%` }}
            />
          </li>
        ))}
      </ul>
    );
  }
  if (chats.length === 0) {
    return (
      <p className="px-3 text-[13px] leading-relaxed text-muted">
        Chats you start here show up in this list, each with a line on what it&apos;s about.
      </p>
    );
  }
  return (
    <>
      {groups.map(([group, groupChats]) => (
        <section key={group} className="mt-4 first-of-type:mt-1">
          <h3 className="text-label px-3 pb-1.5 text-fg/80">{group}</h3>
          <ul className="flex flex-col gap-0.5">
            {groupChats.map((chat) => (
              <ChatItem key={chat.id} chat={chat} active={p.activeChatId === chat.id} p={p} now={now} />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function ChatsList(p: Internal) {
  const now = useNow();
  const onNew = !p.activeChatId;
  const groups = React.useMemo(() => {
    const map = new Map<string, PanelChat[]>();
    const sorted = [...(p.chats ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    for (const chat of sorted) {
      const group = now ? groupOf(chat.updatedAt, now) : "\u00a0";
      map.set(group, [...(map.get(group) ?? []), chat]);
    }
    return [...map.entries()];
  }, [p.chats, now]);

  return (
    <div className="flex flex-col gap-0.5 px-3 pb-4">
      <Link
        href={p.newChatHref}
        onClick={p.onNavigate}
        aria-current={onNew ? "page" : undefined}
        className={cx(
          "relative mb-2 flex h-9 items-center gap-3 rounded-xl px-3 text-[13.5px] tracking-[-0.01em] transition-colors duration-150",
          onNew ? "text-fg" : "text-muted hover:bg-surface-2/70 hover:text-fg",
        )}
      >
        {onNew && <ActivePill id={`project-panel-active-${p.variant}`} />}
        <Plus className="relative size-4" />
        <span className="relative">New chat</span>
      </Link>

      <ChatsContent chats={p.chats} groups={groups} p={p} now={now} />

      {p.chats !== null && (
        <button
          type="button"
          onClick={p.chatActions.onAddExisting}
          className="mt-2 flex h-9 cursor-pointer items-center gap-3 rounded-xl px-3 text-left text-[13px] text-muted transition-colors duration-150 hover:bg-surface-2/70 hover:text-fg"
        >
          <FolderInput className="size-4" />
          Add existing chats
        </button>
      )}
    </div>
  );
}

type TreeNode = { name: string; path: string; folders: TreeNode[]; files: LibraryFile[] };

function sortTree(node: TreeNode): void {
  node.folders.sort((a, b) => a.name.localeCompare(b.name));
  node.files.sort((a, b) => a.path.localeCompare(b.path));
  node.folders.forEach((folder) => sortTree(folder));
}

function buildTree(files: LibraryFile[]): TreeNode {
  const root: TreeNode = { name: "", path: "", folders: [], files: [] };
  for (const file of files) {
    const parts = file.path.split("/");
    let node = root;
    for (const part of parts.slice(0, -1)) {
      const path = node.path ? `${node.path}/${part}` : part;
      let next = node.folders.find((folder) => folder.name === part);
      if (!next) {
        next = { name: part, path, folders: [], files: [] };
        node.folders.push(next);
      }
      node = next;
    }
    node.files.push(file);
  }
  sortTree(root);
  return root;
}

function allFiles(node: TreeNode): LibraryFile[] {
  return [...node.files, ...node.folders.flatMap(allFiles)];
}

const indent = (depth: number) => ({ paddingLeft: `${12 + depth * 14}px` });

const FILE_ICON = { markdown: NotebookText, html: FileCode, code: FileBraces, slides: Presentation } as const;

function FileRow({ file, depth, p }: { file: LibraryFile; depth: number; p: Internal }) {
  const name = file.path.split("/").pop() ?? file.path;
  const type = artifactTypeOf(file.path);
  const Icon = type ? FILE_ICON[type] : FileText;
  return (
    <li className="group/row relative">
      <button
        type="button"
        onClick={() => p.library.onOpenFile(file)}
        style={indent(depth)}
        className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-lg pr-9 text-left text-[13px] tracking-[-0.01em] text-fg/90 transition-colors duration-150 hover:bg-surface-2/70"
      >
        <Icon className="size-3.5 shrink-0 text-muted" />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-muted [@media(hover:hover)]:group-hover/row:opacity-0">
          {formatBytes(file.size)}
        </span>
      </button>
      <RowMenu
        label={`Actions for ${name}`}
        className="top-0.5"
        items={[
          {
            label: "Open",
            icon: <Pencil className="size-3.5" />,
            onSelect: () => p.library.onOpenFile(file),
          },
          { type: "separator" },
          {
            label: "Delete",
            icon: <Trash className="size-3.5" />,
            danger: true,
            onSelect: () => p.library.onDeleteFiles([file.id], name),
          },
        ]}
      />
    </li>
  );
}

function FolderNode({ node, depth, p }: { node: TreeNode; depth: number; p: Internal }) {
  const [open, setOpen] = React.useState(depth === 0 && node.folders.length + node.files.length <= 8);
  const files = allFiles(node);
  return (
    <li>
      <div className="group/row relative">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          style={indent(depth)}
          className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-lg pr-9 text-left text-[13px] tracking-[-0.01em] text-fg/90 transition-colors duration-150 hover:bg-surface-2/70"
        >
          <ChevronRight
            className={cx(
              "-ml-0.5 size-3 shrink-0 text-muted transition-transform duration-300 ease-out-soft",
              open && "rotate-90",
            )}
          />
          <Folder className="size-3.5 shrink-0 text-muted" />
          <span className="min-w-0 flex-1 truncate">{node.name}</span>
          <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-muted [@media(hover:hover)]:group-hover/row:opacity-0">
            {files.length}
          </span>
        </button>
        <RowMenu
          label={`Actions for ${node.name}`}
          className="top-0.5"
          items={[
            {
              label: "Delete folder",
              icon: <Trash className="size-3.5" />,
              danger: true,
              onSelect: () => p.library.onDeleteFiles(files.map((f) => f.id), `${node.name}/`),
            },
          ]}
        />
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.ul
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={spring}
            className="overflow-hidden"
          >
            <TreeItems node={node} depth={depth + 1} p={p} />
          </motion.ul>
        )}
      </AnimatePresence>
    </li>
  );
}

function TreeItems({ node, depth, p }: { node: TreeNode; depth: number; p: Internal }) {
  return (
    <>
      {node.folders.map((f) => <FolderNode key={f.path} node={f} depth={depth} p={p} />)}
      {node.files.map((f) => <FileRow key={f.id} file={f} depth={depth} p={p} />)}
    </>
  );
}

interface MemoryEntriesProps {
  memory: LibraryMemoryFile[];
  you: YouMode;
  adding: boolean;
  name: string;
  onAddingChange: (adding: boolean) => void;
  onNameChange: (name: string) => void;
  onOpen: (file: LibraryMemoryFile) => void;
  onOpenMemorySettings: () => void;
  onAdd: (name: string) => void;
}

function MemoryEntries({
  memory,
  you,
  adding,
  name,
  onAddingChange,
  onNameChange,
  onOpen,
  onOpenMemorySettings,
  onAdd,
}: MemoryEntriesProps) {
  return (
    <>
      {you === "live" && (
        <li>
          <button
            type="button"
            onClick={onOpenMemorySettings}
            style={indent(1)}
            title="Read live from your memory. Change it in project settings."
            className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-lg pr-3 text-left text-[13px] tracking-[-0.01em] text-fg/90 transition-colors duration-150 hover:bg-surface-2/70"
          >
            <Folder className="size-3.5 shrink-0 text-muted" />
            <span className="min-w-0 flex-1 truncate">You</span>
            <span className="shrink-0 font-mono text-[10.5px] text-muted">live · read only</span>
          </button>
        </li>
      )}
      {memory.map((file) => (
        <li key={file.id}>
          <button
            type="button"
            onClick={() => onOpen(file)}
            style={indent(1)}
            className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-lg pr-3 text-left text-[13px] tracking-[-0.01em] text-fg/90 transition-colors duration-150 hover:bg-surface-2/70"
          >
            <FileText className="size-3.5 shrink-0 text-muted" />
            <span className="min-w-0 flex-1 truncate">{file.name}</span>
            {file.fromYou && (
              <span className="shrink-0 font-mono text-[10.5px] text-muted">from You</span>
            )}
          </button>
        </li>
      ))}
      {memory.length === 0 && you !== "live" && (
        <li style={indent(1)} className="py-1.5 pr-3 text-[12.5px] leading-relaxed text-muted">
          Fills in as you chat here.
        </li>
      )}
      <li style={indent(1)} className="pr-1">
        {adding ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim()) return;
              onAdd(name.trim());
              onNameChange("");
              onAddingChange(false);
            }}
          >
            <input
              autoFocus
              data-focus="within"
              aria-label="New memory file name"
              value={name}
              placeholder="File name, e.g. Deadlines"
              onChange={(e) => onNameChange(e.target.value)}
              onBlur={() => {
                if (!name.trim()) onAddingChange(false);
              }}
              onKeyDown={(e) => {
                if (e.key !== "Escape") return;
                onNameChange("");
                onAddingChange(false);
              }}
              className="my-0.5 h-8 w-full rounded-lg bg-elevated px-2.5 text-[13px] outline-none ring-1 ring-line-strong placeholder:text-subtle"
            />
          </form>
        ) : (
          <button
            type="button"
            onClick={() => onAddingChange(true)}
            className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-lg text-left text-[12.5px] text-muted transition-colors duration-150 hover:text-fg"
          >
            <Plus className="size-3.5" />
            Add memory file
          </button>
        )}
      </li>
    </>
  );
}

interface MemoryFolderContentProps {
  library: ProjectPanelProps["library"];
  adding: boolean;
  name: string;
  onAddingChange: (adding: boolean) => void;
  onNameChange: (name: string) => void;
}

function MemoryFolderContent({
  library: l,
  adding,
  name,
  onAddingChange,
  onNameChange,
}: MemoryFolderContentProps): React.JSX.Element {
  if (!l.memoryOn) {
    return (
      <li style={indent(1)} className="py-1.5 pr-3 text-[12.5px] leading-relaxed text-muted">
        Project memory is off.{" "}
        <button
          type="button"
          onClick={l.onMemorySettings}
          className="cursor-pointer text-fg underline underline-offset-2"
        >
          Turn it on
        </button>
      </li>
    );
  }
  if (l.memory === null) {
    return (
      <li style={indent(1)} className="flex h-8 items-center pr-3">
        <span className="h-2.5 w-2/3 animate-pulse rounded-full bg-surface-2" />
      </li>
    );
  }
  return (
    <MemoryEntries
      memory={l.memory}
      you={l.you}
      adding={adding}
      name={name}
      onAddingChange={onAddingChange}
      onNameChange={onNameChange}
      onOpen={l.onOpenMemoryFile}
      onAdd={l.onAddMemoryFile}
      onOpenMemorySettings={l.onMemorySettings}
    />
  );
}

function MemoryFolder({ p }: { p: Internal }) {
  const { library: l } = p;
  const [open, setOpen] = React.useState(true);
  const [adding, setAdding] = React.useState(false);
  const [name, setName] = React.useState("");
  const count = (l.memory?.length ?? 0) + (l.you === "live" ? 1 : 0);

  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        style={indent(0)}
        className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-lg pr-3 text-left text-[13px] font-medium tracking-[-0.01em] transition-colors duration-150 hover:bg-surface-2/70"
      >
        <ChevronRight
          className={cx(
            "-ml-0.5 size-3 shrink-0 text-muted transition-transform duration-300 ease-out-soft",
            open && "rotate-90",
          )}
        />
        <Layers className="size-3.5 shrink-0 text-muted" />
        <span className="flex-1">Memory</span>
        {l.memoryOn ? (
          <span className="font-mono text-[10.5px] font-normal tabular-nums text-muted">{count}</span>
        ) : (
          <span className="font-mono text-[10.5px] font-normal text-muted">off</span>
        )}
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.ul
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={spring}
            className="overflow-hidden"
          >
            <MemoryFolderContent
              library={l}
              adding={adding}
              name={name}
              onAddingChange={setAdding}
              onNameChange={setName}
            />
          </motion.ul>
        )}
      </AnimatePresence>
    </li>
  );
}

interface LibraryFilesProps {
  tree: TreeNode | null;
  p: Internal;
}

function LibraryFiles({ tree, p }: LibraryFilesProps): React.JSX.Element {
  if (tree === null) {
    return (
      <ul aria-label="Loading files" className="flex flex-col gap-3 px-6 pt-1">
        {[64, 80, 52].map((w, i) => (
          <li
            key={i}
            className="h-2.5 animate-pulse rounded-full bg-surface-2"
            style={{ width: `${w}%` }}
          />
        ))}
      </ul>
    );
  }
  if (tree.folders.length + tree.files.length === 0) {
    return (
      <p className="px-6 text-[13px] leading-relaxed text-muted">
        Nothing here yet. Add notes, papers or a code folder, and each chat reads what it needs.
      </p>
    );
  }
  return (
    <ul className="flex flex-col gap-px px-3">
      <TreeItems node={tree} depth={0} p={p} />
    </ul>
  );
}

function LibraryView(p: Internal) {
  const { library: l } = p;
  const [dropping, setDropping] = React.useState(false);
  const tree = React.useMemo(() => (l.files ? buildTree(l.files) : null), [l.files]);

  return (
    <div
      className="relative flex min-h-full flex-col"
      onDragOver={(e) => {
        if (!l.onDropData) return;
        e.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={(e) => {
        if (!l.onDropData) return;
        e.preventDefault();
        setDropping(false);
        l.onDropData(e.dataTransfer);
      }}
    >
      <ul className="flex flex-col gap-px px-3">
        <MemoryFolder p={p} />
      </ul>

      <h3 className="text-label mt-6 px-6 pb-2 text-fg/80">Files</h3>
      <LibraryFiles tree={tree} p={p} />

      {l.uploading && (
        <div className="mx-6 mt-4 flex items-center gap-2.5 text-[12.5px] text-muted" role="status">
          <Spinner className="size-3.5" />
          Encrypting and adding {l.uploading.done} of {l.uploading.total}…
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2 px-6 pb-4">
        <AddButtons
          onAddFiles={l.onAddFiles}
          onAddFolder={l.onAddFolder}
          disabled={!!l.uploading}
          size="sm"
        />
      </div>

      <DropOverlay active={dropping} label="Drop to add to the Library" note="Text, code and PDF" />
    </div>
  );
}

const COMPACT_HEADER = 520;

const smallButton =
  "flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium transition-[opacity,background-color,transform] duration-150 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-40";

const field =
  "w-full bg-transparent outline-none transition-colors duration-150 placeholder:text-subtle focus:bg-elevated";

type EditorView = "preview" | "edit";
type EditorDraft = { name: string; description: string; content: string };

interface LeavingBannerProps {
  leaving: boolean;
  onDiscard: () => void;
  onSaveAndClose: () => void;
}

function LeavingBanner({ leaving, onDiscard, onSaveAndClose }: LeavingBannerProps): React.JSX.Element {
  return (
    <AnimatePresence initial={false}>
      {leaving && (
        <motion.div
          role="alert"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={spring}
          className="shrink-0 overflow-hidden border-b border-line bg-elevated"
        >
          <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
            <p className="min-w-0 flex-1 text-[12.5px] text-muted">
              This file has changes you haven&apos;t saved.
            </p>
            <button
              type="button"
              onClick={onDiscard}
              className={cx(smallButton, "text-danger hover:bg-danger/10")}
            >
              Discard
            </button>
            <button
              type="button"
              onClick={onSaveAndClose}
              className={cx(smallButton, "bg-inverse text-on-inverse hover:opacity-85")}
            >
              Save and close
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

interface EditorBodyProps {
  item: OpenLibraryItem;
  memory: LibraryMemoryFile | null;
  name: string | undefined;
  draft: EditorDraft;
  onDraftChange: React.Dispatch<React.SetStateAction<EditorDraft>>;
  type: ArtifactType | null;
  viewing: FileVersionsProps["viewing"];
  versions: FileVersionsProps | undefined;
  document: string;
  runs: boolean;
  previewing: boolean;
  frameRef: React.RefObject<HTMLIFrameElement | null>;
  onRetryOpen: () => void;
}

function EditorBody({
  item,
  memory,
  name,
  draft,
  onDraftChange,
  type,
  viewing,
  versions,
  document,
  runs,
  previewing,
  frameRef,
  onRetryOpen,
}: EditorBodyProps): React.JSX.Element {
  if (memory) {
    return (
      <>
        <input
          data-focus="within"
          aria-label="File name"
          value={draft.name}
          placeholder="File name"
          onChange={(e) => onDraftChange((d) => ({ ...d, name: e.target.value }))}
          className={cx(
            field,
            "h-11 shrink-0 border-b border-line px-4 text-[14px] font-medium tracking-[-0.01em]",
          )}
        />
        <input
          data-focus="within"
          aria-label="What this file is for"
          value={draft.description}
          placeholder="What this file is for"
          onChange={(e) => onDraftChange((d) => ({ ...d, description: e.target.value }))}
          className={cx(field, "h-10 shrink-0 border-b border-line px-4 text-[13px] text-muted")}
        />
        <NumberedTextArea
          label="Content"
          value={draft.content}
          placeholder="What Karui should remember here"
          onChange={(content) => onDraftChange((d) => ({ ...d, content }))}
        />
      </>
    );
  }
  if (item.kind === "file" && item.error) {
    return (
      <div className="px-6 pt-5" role="alert">
        <p className="text-[13px] leading-relaxed text-muted">{item.error}</p>
        <button
          type="button"
          onClick={onRetryOpen}
          className={cx(
            smallButton,
            "mt-3 text-fg ring-1 ring-inset ring-line-strong hover:bg-surface-2/70",
          )}
        >
          Try again
        </button>
      </div>
    );
  }
  if (item.kind === "file" && item.content === null) {
    return (
      <div className="flex flex-col gap-2.5 px-4 pt-4" aria-label="Opening file">
        {[92, 78, 85, 60, 88, 40, 70].map((w, i) => (
          <span
            key={i}
            className="h-2.5 animate-pulse rounded-full bg-surface-2"
            style={{ width: `${w}%` }}
          />
        ))}
      </div>
    );
  }
  if (type && viewing) {
    return (
      <VersionPaper
        name={name ?? ""}
        type={type}
        viewing={viewing}
        onRetry={() => versions?.onView(viewing.version)}
        frameRef={frameRef}
      />
    );
  }
  if (previewing) {
    let preview: React.ReactNode;
    if (runs) {
      preview = <RunningSite title={name ?? ""} document={document} />;
    } else if (type === "slides") {
      preview = <SlideDeck title={name ?? ""} source={draft.content} frameRef={frameRef} />;
    } else {
      preview = (
        <DocumentPaper
          title={name ?? ""}
          document={document}
          frameRef={frameRef}
          note={type === "markdown"}
        />
      );
    }
    return (
      <div className={cx("min-h-0 flex-1", type === "slides" && "p-3")}>
        {preview}
      </div>
    );
  }
  return (
    <NumberedTextArea
      label={`Content of ${name}`}
      value={draft.content}
      spellCheck={type === "markdown"}
      language={type === "code" ? codeLanguageOf(name).prism : undefined}
      onChange={(content) => onDraftChange((d) => ({ ...d, content }))}
    />
  );
}

interface LibraryEditorProps {
  item: OpenLibraryItem;
  p: Internal;
}

function LibraryEditor({ item, p }: LibraryEditorProps) {
  const l = p.library;
  const memory = item.kind === "memory" ? item.file : null;
  const file = item.kind === "file" ? item.file : null;
  const [draft, setDraft] = React.useState(
    memory
      ? { name: memory.name, description: memory.description, content: memory.content }
      : { name: "", description: "", content: item.kind === "file" ? (item.content ?? "") : "" },
  );
  const [leaving, setLeaving] = React.useState(false);

  const dirty = memory
    ? draft.name !== memory.name ||
      draft.description !== memory.description ||
      draft.content !== memory.content
    : item.kind === "file" && item.content !== null && draft.content !== item.content;

  const save = () => {
    if (!dirty || l.saving) return;
    if (memory) l.onSaveMemoryFile(memory.id, { ...draft, name: draft.name.trim() || memory.name });
    else l.onSaveFile(item.file.id, draft.content);
  };
  const back = () => (dirty ? setLeaving(true) : l.onCloseItem());

  const name = memory ? draft.name || "Untitled" : file?.path.split("/").pop();
  const folder = memory ? null : file?.path.split("/").slice(0, -1).join("/");
  const pdf = file ? file.path.toLowerCase().endsWith(".pdf") : false;
  const memorySubtitle = memory?.fromYou ? "Memory · copied from You" : "Memory";
  const subtitle = memory
    ? memorySubtitle
    : [folder, file ? formatBytes(file.size) : null, pdf && "text from the PDF"].filter(Boolean).join(" · ");

  const type = file ? artifactTypeOf(file.path) : null;
  const paged = type !== null && type !== "code";
  const [view, setView] = React.useState<EditorView>(paged ? "preview" : "edit");
  const frameRef = React.useRef<HTMLIFrameElement>(null);
  const loaded = item.kind === "file" && item.content !== null && !item.error;
  const previewing = paged && view === "preview" && loaded;
  // A site with a script runs here as it does in the chat, so it can't be printed.
  const runs = React.useMemo(
    () => previewing && runsScript({ type, content: draft.content }),
    [previewing, type, draft.content],
  );
  const document = React.useMemo(() => {
    if (!previewing || type === "slides") return "";
    return runs
      ? runningPage({ title: name ?? "", content: draft.content }, { nonce: pageNonce() })
      : toDocument({ title: name ?? "", type, content: draft.content });
  }, [previewing, runs, type, name, draft.content]);
  const versions = type && loaded ? l.versions : undefined;
  const viewing = versions?.viewing ?? null;
  const printable = viewing ? paged && !runsScript({ type, content: viewing.content ?? "" }) : previewing && !runs;
  const current = { number: file?.version ?? 1, kept: !!file?.kept };

  const rootRef = React.useRef<HTMLDivElement>(null);
  const compact = useNarrow(rootRef, COMPACT_HEADER);
  const { sidebarHidden } = React.useContext(ShellContext);
  const now = useNow();
  const toolbar = type !== null && loaded;
  const menuItems: MenuItem[] = [];
  if (toolbar && paged && compact && !viewing) {
    menuItems.push(
      { type: "header", content: <p className="text-label text-muted">View</p> },
      { label: "Preview", checked: view === "preview", onSelect: () => setView("preview") },
      { label: "Edit", checked: view === "edit", onSelect: () => setView("edit") },
      { type: "separator" },
    );
  }
  if (compact && versions) {
    menuItems.push(...versionMenuItems(current, !dirty, versions, now), { type: "separator" });
  }
  if (printable) {
    menuItems.push(
      {
        label: "Print or save as PDF",
        icon: <Printer className="size-3.5" />,
        onSelect: () => frameRef.current?.contentWindow?.print(),
      },
      { type: "separator" },
    );
  }
  if (viewing && versions) {
    menuItems.push({
      label: `Delete v${viewing.version.number}`,
      icon: <Trash className="size-3.5" />,
      danger: true,
      onSelect: () => versions.onDelete(viewing.version),
    });
  }
  menuItems.push({
    label: "Delete file",
    icon: <Trash className="size-3.5" />,
    danger: true,
    onSelect: () => (memory ? l.onDeleteMemoryFile(memory) : l.onDeleteFiles([item.file.id], name ?? "")),
  });
  let shownSubtitle = subtitle;
  if (viewing) {
    shownSubtitle = [
      `v${viewing.version.number}`,
      now && exactStamp(viewing.version.savedAt, now),
      "read only",
    ].filter(Boolean).join(" · ");
  } else if (toolbar && compact) {
    shownSubtitle = `v${current.number} · ${subtitle}`;
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      save();
    }
    if (e.key !== "Escape") return;
    if (viewing) versions?.onView(null);
    else if (!dirty) l.onCloseItem();
  };

  return (
    <div ref={rootRef} className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      <div
        className={cx(
          "flex shrink-0 items-center gap-1 border-line pl-2 pr-3 md:pr-4",
          p.expanded ? "h-14 border-b" : "h-12 border-y",
          p.expanded && sidebarHidden && "md:pl-14",
        )}
      >
        <button
          type="button"
          onClick={back}
          aria-label="Back to Library"
          title="Back to Library"
          className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-full text-muted transition-colors duration-150 hover:bg-surface-2 hover:text-fg"
        >
          <ArrowLeft className="size-4" />
        </button>
        <div className="min-w-0 flex-1 px-1">
          <p className="flex items-center gap-1.5 text-[13px] font-medium tracking-[-0.01em]">
            <span className="truncate">{name}</span>
            {dirty && <span className="size-1.5 shrink-0 rounded-full bg-fg" aria-label="Unsaved changes" />}
          </p>
          <p className="truncate font-mono text-[10.5px] text-muted" title={shownSubtitle}>
            {shownSubtitle}
          </p>
        </div>
        {toolbar && !compact && (
          <>
            {versions && <VersionPicker current={current} canKeep={!dirty} p={versions} />}
            {!viewing && paged && (
              <Segmented
                id={`library-view-${p.variant}`}
                label="View"
                size="sm"
                className="mx-1 shrink-0"
                options={[
                  { value: "preview", label: "Preview" },
                  { value: "edit", label: "Edit" },
                ]}
                value={view}
                onChange={setView}
              />
            )}
          </>
        )}
        {p.onToggleExpand && (
          <button
            type="button"
            onClick={p.onToggleExpand}
            aria-label={p.expanded ? "Show the chat again" : "Expand over the chat"}
            title={p.expanded ? "Show the chat again" : "Expand over the chat"}
            className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-full text-muted transition-colors duration-150 hover:bg-surface-2 hover:text-fg max-md:hidden"
          >
            {p.expanded ? <Shrink className="size-3.5" /> : <Expand className="size-3.5" />}
          </button>
        )}
        <Menu
          label={`Actions for ${name}`}
          sheetTitle={name ?? "File"}
          items={menuItems}
          onOpenChange={(open) => open && compact && versions?.onLoad()}
        >
          {({ open, triggerProps }) => (
            <button
              {...triggerProps}
              aria-label={`Actions for ${name}`}
              className={cx(
                "grid size-8 shrink-0 cursor-pointer place-items-center rounded-full text-muted transition-colors duration-150 hover:bg-surface-2 hover:text-fg",
                open && "bg-surface-2 text-fg",
              )}
            >
              <Ellipsis />
            </button>
          )}
        </Menu>
        {viewing && versions ? (
          <button
            type="button"
            onClick={() => versions.onRestore(viewing.version)}
            disabled={viewing.content === null || versions.restoring}
            title={`Makes v${viewing.version.number} the newest version, v${current.number + 1}`}
            className={cx(smallButton, "ml-1 bg-inverse text-on-inverse hover:opacity-85")}
          >
            {versions.restoring ? <Spinner inverse className="size-3" /> : <RotateCcw className="size-3" />}
            Restore
          </button>
        ) : (
          <Tooltip keys={["Mod", "S"]} align="end" className="ml-1">
            <button
              type="button"
              onClick={save}
              disabled={!dirty}
              className={cx(smallButton, "bg-inverse text-on-inverse hover:opacity-85")}
            >
              {l.saving && <Spinner inverse className="size-3" />}
              Save
            </button>
          </Tooltip>
        )}
      </div>
      <LeavingBanner
        leaving={leaving}
        onDiscard={l.onCloseItem}
        onSaveAndClose={() => {
          save();
          l.onCloseItem();
        }}
      />
      <EditorBody
        item={item}
        memory={memory}
        name={name}
        draft={draft}
        onDraftChange={setDraft}
        type={type}
        viewing={viewing}
        versions={versions}
        document={document}
        runs={runs}
        previewing={previewing}
        frameRef={frameRef}
        onRetryOpen={l.onRetryOpen}
      />
    </div>
  );
}

function editorKey(item: OpenLibraryItem): string {
  const loaded = item.kind === "file" && item.content !== null;
  const revision = item.kind === "file" ? (item.revision ?? 0) : 0;
  return `${item.kind}-${item.file.id}-${loaded}-${revision}`;
}

function PanelBody(p: Internal): React.JSX.Element {
  if (p.error) {
    return (
      <div className="px-6 pt-4" role="alert">
        <p className="text-[13px] leading-relaxed text-muted">{p.error.message}</p>
        <button
          type="button"
          onClick={p.error.onRetry}
          className="mt-3 flex h-8 cursor-pointer items-center rounded-full px-3 text-[12.5px] text-fg ring-1 ring-inset ring-line-strong transition-colors duration-150 hover:bg-surface-2/70"
        >
          Try again
        </button>
      </div>
    );
  }
  if (p.view === "chats") return <ChatsList {...p} />;
  return <LibraryView {...p} />;
}

export function ProjectPanel(p: Internal): React.JSX.Element {
  const usage = p.library.usage;
  const editing = p.view === "library" && !p.error ? p.library.open : null;
  const docked = p.variant === "docked";
  let widthClass = "w-[min(400px,90vw)]";
  if (docked) widthClass = "border-l border-line";
  else if (editing) widthClass = "w-screen";
  return (
    <aside
      aria-label="Project"
      style={docked ? { width: p.width } : undefined}
      className={cx("flex h-full shrink-0 flex-col overflow-hidden bg-surface", widthClass)}
    >
      <div
        className={cx(
          "flex h-14 shrink-0 items-center justify-between gap-2 pl-4 pr-3 md:pr-4",
          p.expanded && editing && "hidden",
        )}
      >
        <Segmented
          id={`project-panel-view-${p.variant}`}
          label="Show"
          size="sm"
          className="w-[11.5rem]"
          options={[
            { value: "chats", label: "Chats" },
            { value: "library", label: "Library" },
          ]}
          value={p.view}
          onChange={p.onView}
        />
        <button
          type="button"
          onClick={p.onClose}
          aria-label={docked ? "Hide project panel" : "Close project panel"}
          title={docked ? "Hide project panel" : "Close project panel"}
          className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-muted transition-[background-color,color,transform] duration-150 hover:bg-surface-2 hover:text-fg active:scale-[0.94]"
        >
          {docked ? <PanelRight className="size-[18px]" /> : <X className="size-[18px]" />}
        </button>
      </div>

      {editing ? (
        <LibraryEditor key={editorKey(editing)} item={editing} p={p} />
      ) : (
        <div className="relative min-h-0 flex-1">
          <div className="absolute inset-0 overflow-y-auto overflow-x-hidden overscroll-contain pt-2 [mask-image:linear-gradient(to_bottom,transparent,black_10px,black_calc(100%-20px),transparent)]">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={p.view}
                initial={{ opacity: 0, x: p.view === "library" ? 10 : -10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, transition: { duration: 0.1 } }}
                transition={spring}
                className="min-h-full"
              >
                <PanelBody {...p} />
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      )}

      {p.view === "library" && usage && !p.error && !editing && (
        <div className="shrink-0 border-t border-line px-5 py-3.5">
          <UsageMeter usage={usage} />
        </div>
      )}
    </aside>
  );
}
