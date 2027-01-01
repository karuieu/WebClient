"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { deletionErrorText, SESSION_EXPIRED_MESSAGE } from "@/lib/core/api";
import { statusOf } from "@/lib/core/errors";
import {
  type Chat,
  deleteChat,
  getChats,
  getMessages,
  renameChat,
  starChat,
} from "@/lib/chat/chat";
import { chatCreated, chatRenamed, chatsChanged, projectsChanged } from "@/lib/core/events";
import { visibleMessages } from "@/lib/messages/conversation";
import { parseMessageContent } from "@/lib/messages/vision";
import {
  assignChatToProject,
  deleteProject,
  getProjects,
  type Project,
  starProject,
  unassignChatFromProject,
} from "@/lib/projects/projects";
import { useToast } from "@/components/Toast";
import { ConfirmDeleteDialog, ProjectPickerDialog } from "@/components/app/Dialogs";
import type { ProjectSettingsTab } from "@/components/app/project/ProjectSettings";
import type { SidebarChat, SidebarProject } from "@/components/app/Sidebar";
import { ProjectSettingsHost } from "@/components/wired/ProjectSettingsHost";

type LibraryActions = {
  onStarChat: (chat: SidebarChat) => Promise<void>;
  onRenameChat: (chat: SidebarChat, title: string) => Promise<void>;
  onMoveChat: (chat: SidebarChat) => Promise<void>;
  onDeleteChat: (chat: SidebarChat) => Promise<void>;
  onMoveChats: (ids: string[]) => Promise<void>;
  onDeleteChats: (ids: string[]) => Promise<void>;
  onUnstarProject: (project: SidebarProject) => Promise<void>;
  onToggleStarProject: (id: string) => Promise<void>;
  onEditProject: (project: SidebarProject) => void;
  onOpenProjectSettings: (id: string, tab?: ProjectSettingsTab) => void;
  onDeleteProject: (project: SidebarProject) => void;
};

type LibraryValue = {
  chats: SidebarChat[];
  raw: { chats: Chat[]; projects: Project[] };
  loading: boolean;
  actions: LibraryActions | null;
};

export const LibraryContext = React.createContext<LibraryValue>({
  chats: [],
  raw: { chats: [], projects: [] },
  loading: true,
  actions: null,
});

type Pending =
  | { kind: "delete-chat"; chats: Chat[]; preview: string | null }
  | { kind: "delete-project"; project: Project }
  | { kind: "move"; chats: Chat[]; projects: Project[] }
  | null;

function sectionOf(pathname: string): "new" | "chats" | "projects" | "artifacts" | "workspace" | null {
  if (pathname.startsWith("/new")) return "new";
  if (pathname.startsWith("/chats")) return "chats";
  if (pathname.startsWith("/projects")) return "projects";
  if (pathname.startsWith("/artifacts")) return "artifacts";
  if (pathname.startsWith("/workspace")) return "workspace";
  return null;
}

function newestFirst(a: Chat, b: Chat): number {
  return new Date(b.updated_at ?? b.created_at).getTime() - new Date(a.updated_at ?? a.created_at).getTime();
}

async function firstUserMessage(chatId: string): Promise<string> {
  try {
    const messages = await getMessages(chatId);
    const userMessage = visibleMessages(messages, {}).find((message) => message.role === "user");
    if (!userMessage) return "";
    const parsed = parseMessageContent(userMessage.content);
    if (parsed.text) return parsed.text;
    if (parsed.images.length) return "(image attachment)";
    if (parsed.files.length) return "(file attachment)";
    return "";
  } catch {
    return "";
  }
}

export function useLibrary(): Omit<LibraryValue, "actions"> & {
  starredProjects: SidebarProject[];
  error: string | undefined;
  retry: () => Promise<void>;
  active: {
    section: "new" | "chats" | "projects" | "artifacts" | "workspace" | null;
    chatId: string | null;
    projectId: string | null;
  };
  actions: LibraryActions;
  dialogs: React.JSX.Element;
} {
  const router = useRouter();
  const pathname = usePathname();
  const { showSuccess, showError } = useToast();
  const [chats, setChats] = React.useState<Chat[]>([]);
  const [projects, setProjects] = React.useState<Project[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string>();
  const [pending, setPending] = React.useState<Pending>(null);
  const [busy, setBusy] = React.useState(false);
  const [projectSettings, setProjectSettings] = React.useState<
    { id: string; tab: ProjectSettingsTab } | null
  >(null);
  const closeProjectSettings = React.useCallback(() => setProjectSettings(null), []);

  const segments = pathname.split("/").filter(Boolean);
  let activeChatId: string | null = null;
  if (segments[0] === "chat") activeChatId = segments[1] ?? null;
  else if (segments[0] === "projects") activeChatId = segments[2] ?? null;
  const activeProjectId = segments[0] === "projects" ? (segments[1] ?? null) : null;

  const created = React.useRef<{ chat: Chat; at: number }[]>([]);
  const generation = React.useRef(0);
  const load = React.useCallback(async () => {
    const attempt = ++generation.current;
    const startedAt = performance.now();
    const [chatsResult, projectsResult] = await Promise.allSettled([getChats(), getProjects()]);
    if (attempt !== generation.current) return;
    if (projectsResult.status === "fulfilled") {
      setProjects(projectsResult.value);
    } else {
      showError("Failed to load projects");
    }
    if (chatsResult.status === "fulfilled") {
      const listed = new Set(chatsResult.value.map((chat) => chat.id));
      const newer = created.current
        .filter(({ chat, at }) => at >= startedAt && !listed.has(chat.id))
        .map(({ chat }) => chat);
      setChats([...newer, ...chatsResult.value].sort(newestFirst));
      setError(undefined);
    } else {
      setError(
        statusOf(chatsResult.reason) === 401
          ? SESSION_EXPIRED_MESSAGE
          : "Check your connection and try again.",
      );
      showError("Failed to load chats");
    }
    setLoading(false);
  }, [showError]);

  const retry = React.useCallback(() => {
    setLoading(true);
    return load();
  }, [load]);

  React.useEffect(() => {
    load();
    const reload = () => void load();
    const stops = [
      chatCreated.listen((chat) => {
        created.current.push({ chat, at: performance.now() });
        setChats((all) => [chat, ...all.filter((c) => c.id !== chat.id)]);
      }),
      chatsChanged.listen(reload),
      projectsChanged.listen(reload),
    ];
    return () => stops.forEach((stop) => stop());
  }, [load]);

  const pickChats = (ids: string[]) => chats.filter((chat) => ids.includes(chat.id));

  const moveChats = async (ids: string[]) => {
    const list = pickChats(ids);
    if (!list.length) return;
    const all = await getProjects().catch(() => projects);
    setPending({ kind: "move", chats: list, projects: all });
  };

  const deleteChats = async (ids: string[]) => {
    const list = pickChats(ids);
    if (!list.length) return;
    setPending({
      kind: "delete-chat",
      chats: list,
      preview: list.length === 1 ? await firstUserMessage(list[0].id) : null,
    });
  };
  const findProject = (id: string) => projects.find((project) => project.id === id);

  const actions = {
    onStarChat: async (c: SidebarChat) => {
      try {
        const { starred } = await starChat(c.id);
        setChats((all) => all.map((x) => (x.id === c.id ? { ...x, starred } : x)));
      } catch {
        showError("Failed to star chat");
      }
    },
    onRenameChat: async (c: SidebarChat, title: string) => {
      try {
        await renameChat(c.id, title);
        setChats((all) => all.map((x) => (x.id === c.id ? { ...x, title } : x)));
        chatRenamed.emit({ id: c.id, title });
      } catch {
        showError("Failed to rename chat");
      }
    },
    onMoveChat: (c: SidebarChat) => moveChats([c.id]),
    onDeleteChat: (c: SidebarChat) => deleteChats([c.id]),
    onMoveChats: moveChats,
    onDeleteChats: deleteChats,
    onUnstarProject: async (p: SidebarProject) => {
      try {
        await starProject(p.id);
        setProjects((all) => all.map((x) => (x.id === p.id ? { ...x, starred: false } : x)));
        projectsChanged.emit();
      } catch {
        showError("Failed to unstar project");
      }
    },
    onToggleStarProject: async (id: string) => {
      try {
        const { starred } = await starProject(id);
        setProjects((all) => all.map((x) => (x.id === id ? { ...x, starred } : x)));
        projectsChanged.emit();
      } catch {
        showError("Failed to star project");
      }
    },
    onEditProject: (p: SidebarProject) => setProjectSettings({ id: p.id, tab: "general" }),
    onOpenProjectSettings: (id: string, tab: ProjectSettingsTab = "general") =>
      setProjectSettings({ id, tab }),
    onDeleteProject: (p: SidebarProject) => {
      const project = findProject(p.id);
      if (project) setPending({ kind: "delete-project", project });
    },
  };

  const close = () => {
    setBusy(false);
    setPending(null);
  };

  const deleteKind = pending?.kind === "delete-project" ? "project" : "chat";
  const deleteCount = pending?.kind === "delete-chat" ? pending.chats.length : 1;
  let deleteName = "";
  if (pending?.kind === "delete-chat") deleteName = pending.chats[0].title || "New chat";
  else if (pending?.kind === "delete-project") deleteName = pending.project.name;

  let moveTitle = "";
  let currentProjectId: string | null = null;
  let moveProjects: { id: string; name: string }[] = [];
  if (pending?.kind === "move") {
    const list = pending.chats;
    moveTitle = list.length === 1 ? list[0].title || "New chat" : `${list.length} chats`;
    const firstProject = list[0].project_id;
    if (list.every((chat) => chat.project_id === firstProject)) currentProjectId = firstProject ?? null;
    moveProjects = pending.projects.map((project) => ({ id: project.id, name: project.name }));
  }

  const confirmDelete = async () => {
    if (!pending) return;
    setBusy(true);
    if (pending.kind === "delete-chat") {
      const list = pending.chats;
      const results = await Promise.allSettled(list.map((chat) => deleteChat(chat.id)));
      const gone = list.filter((_, i) => results[i].status === "fulfilled").map((chat) => chat.id);
      const failure = results.find((r): r is PromiseRejectedResult => r.status === "rejected")?.reason;
      setChats((all) => all.filter((chat) => !gone.includes(chat.id)));
      if (gone.length < list.length) {
        showError(
          deletionErrorText(
            failure,
            list.length === 1 ? "Failed to delete chat" : "Some chats couldn't be deleted",
          ),
        );
      } else {
        showSuccess(
          list.length === 1
            ? `Chat "${list[0].title || "New chat"}" deleted`
            : `${list.length} chats deleted`,
        );
      }
      if (activeChatId && gone.includes(activeChatId)) {
        router.push(activeProjectId ? `/projects/${activeProjectId}` : "/new");
      }
      load();
    } else if (pending.kind === "delete-project") {
      const { project } = pending;
      try {
        await deleteProject(project.id);
        setProjects((all) => all.filter((x) => x.id !== project.id));
        showSuccess(`Project "${project.name}" deleted`);
        projectsChanged.emit({ id: project.id, deleted: true });
        setProjectSettings(null);
        if (activeProjectId === project.id) router.push("/projects");
      } catch (error) {
        showError(deletionErrorText(error, "Failed to delete project"));
      }
    }
    close();
  };

  const moveChatsToProject = async (projectId: string | null) => {
    if (pending?.kind !== "move") return;
    const list = pending.chats;
    setBusy(true);
    const results = await Promise.allSettled(
      list.map((chat) => {
        if (projectId) return assignChatToProject(projectId, chat.id);
        if (chat.project_id) return unassignChatFromProject(chat.project_id, chat.id);
        return Promise.resolve();
      }),
    );
    const moved = list.filter((_, i) => results[i].status === "fulfilled").map((chat) => chat.id);
    setChats((all) =>
      all.map((chat) => (moved.includes(chat.id) ? { ...chat, project_id: projectId ?? undefined } : chat))
    );
    if (moved.length < list.length) {
      showError(projectId ? "Failed to add to project" : "Failed to remove from project");
    }
    projectsChanged.emit();
    close();
  };

  const dialogs = (
    <>
      <ConfirmDeleteDialog
        open={pending?.kind === "delete-chat" || pending?.kind === "delete-project"}
        onClose={close}
        deleting={busy}
        kind={deleteKind}
        count={deleteCount}
        name={deleteName}
        preview={pending?.kind === "delete-chat" ? pending.preview : null}
        onConfirm={confirmDelete}
      />
      <ProjectPickerDialog
        open={pending?.kind === "move"}
        onClose={close}
        moving={busy}
        chatTitle={moveTitle}
        currentProjectId={currentProjectId}
        projects={moveProjects}
        onCreateProject={() => {
          close();
          router.push("/projects");
        }}
        onMove={moveChatsToProject}
      />
      <ProjectSettingsHost
        projectId={projectSettings?.id ?? null}
        tab={projectSettings?.tab ?? "general"}
        onTab={(tab) => setProjectSettings((cur) => cur && { ...cur, tab })}
        onClose={closeProjectSettings}
        onDelete={(project) => setPending({ kind: "delete-project", project })}
      />
    </>
  );

  const section = sectionOf(pathname);

  return {
    chats: chats.map<SidebarChat>((c) => ({
      id: c.id,
      title: c.title || "New chat",
      starred: c.starred,
      projectId: c.project_id,
      projectName: c.project_id ? findProject(c.project_id)?.name : undefined,
      updatedAt: c.updated_at ?? c.created_at,
    })),
    starredProjects: projects.filter((p) => p.starred).map<SidebarProject>((p) => ({
      id: p.id,
      name: p.name,
    })),
    raw: { chats, projects },
    loading,
    error,
    retry,
    active: { section, chatId: activeChatId, projectId: activeProjectId },
    actions,
    dialogs,
  };
}
