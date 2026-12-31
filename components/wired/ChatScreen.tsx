"use client";

import { isPaidTier } from "@/lib/account/plan";
import * as React from "react";
import { notFound, useRouter } from "next/navigation";
import {
  compressChatNow,
  getCompressionGate,
  getMessages,
  invalidateSummaryForMessage,
  loadChat,
  type Message,
  MessageSaveError,
  readReferencedArtifact,
  setChatMemory,
  type TurnRequest,
} from "@/lib/chat/chat";
import type { CompressionOutcome, CompressionQuota } from "@/lib/chat/compression";
import { askInBranch, branchChat } from "@/lib/chat/branchChat";
import {
  selectVersion,
  showNewest,
  visibleMessages,
  withNewVersion,
  withoutTurn,
} from "@/lib/messages/conversation";
import { statusOf, StoppedError } from "@/lib/core/errors";
import {
  clearChatStream,
  getChatStream,
  startRetryStream,
  startSaveStream,
  startSendStream,
  stopChatStream,
  subscribeChatStream,
  unsavedUserMessage,
} from "@/lib/chat/chatStream";
import { openedChat } from "@/lib/chat/openedChats";
import { registerDraftRescue } from "@/lib/ui/draftRescue";
import { clearQuoted, markQuoted } from "@/lib/messages/quotedHighlight";
import { clearPendingFocus, peekPendingFocus, subscribePendingFocus } from "@/lib/search/searchFocus";
import { clearSearchTerms, markSearchTerms } from "@/lib/search/searchHighlight";
import { downloadArtifact } from "@/lib/artifacts/artifacts";
import { saveArtifactToLibrary } from "@/lib/projects/projectFiles";
import { toBlockquote } from "@/lib/messages/quote";
import { getUser } from "@/lib/account/session";
import {
  createSkill,
  draftStatus,
  listSkills,
  type Skill,
  SKILL_COUNT_LIMIT,
  skillFits,
  updateSkill,
} from "@/lib/chat/skills";
import { chatRenamed, skillsChanged } from "@/lib/core/events";
import type { ArtifactData, ArtifactMention, SkillDraftData } from "@/components/app/chat/Messages";
import { useTabTitle } from "@/lib/ui/tabTitle";
import { useToast } from "@/components/Toast";
import { ChatView, type HeaderProject } from "@/components/app/chat/ChatView";
import { DropOverlay } from "@/components/app/DropOverlay";
import { useComposer } from "@/components/wired/useComposer";
import { LibraryContext } from "@/components/wired/useLibrary";
import {
  artifactPanelOf,
  type CardImages,
  errorText,
  pendingQuestions,
  resetTime,
  type ShownArtifact,
  type Streaming,
  toViewData,
  useEnclave,
  useFollowNewVersions,
} from "@/components/wired/messageView";
import { useCardImageLoader } from "@/components/wired/useCardImages";
import type { ProjectLibrary } from "@/components/wired/ProjectScreen";
import { useGoogleDocsExport } from "@/components/wired/useGoogleDocsExport";
import { useMessageEdit } from "@/components/wired/useMessageEdit";
import { useOpenBranch } from "@/components/wired/useOpenBranch";

const COMPRESSION_FAILED: Record<Exclude<CompressionOutcome, "done">, string> = {
  nothing: "There's nothing left to condense in this conversation.",
  quota: "You've used up condensing for now. Please try again after the limit resets.",
  unavailable: "Couldn't condense this conversation right now. Please try again in a moment.",
};

type ChatInProject = {
  routeProjectId: string;
  header: HeaderProject;
  library: ProjectLibrary;
  onSidePanelOpen: (open: boolean) => void;
};

type ChatScreenProps = {
  chatId: string;
  project?: ChatInProject;
};

type Action =
  | { kind: "submit" }
  | { kind: "retry"; messageId: string }
  | { kind: "branch"; messageId: string }
  | { kind: "answer"; id: string; answer: string };

function splitAtEdited(shown: Message[], edited: Message): { before: Message[]; turn: Message[]; last: boolean } {
  const at = shown.findIndex((m) =>
    m.id === edited.id || (!!edited.variant_group && m.variant_group === edited.variant_group)
  );
  const turn = at < 0 ? [] : shown.slice(at);
  return { before: shown.slice(0, at), turn, last: !turn.slice(1).some((m) => m.role === "user") };
}

function lastModelOf(messages: Message[]): string | undefined {
  return messages.findLast((m) => m.role === "assistant" && m.model)?.model;
}

export function ChatScreen({ chatId, project }: ChatScreenProps): React.JSX.Element {
  const router = useRouter();
  const { showError, showSuccess } = useToast();
  const library = React.useContext(LibraryContext);

  const [opened] = React.useState(() => openedChat(chatId));
  const [messages, setMessages] = React.useState<Message[]>(opened?.messages ?? []);
  const [title, setTitle] = React.useState(opened?.chat.title ?? "");
  const [copy, setCopy] = React.useState<"loading" | "current" | "failed">("loading");
  const loading = copy === "loading" && !opened;
  const [missing, setMissing] = React.useState(false);
  const [stream, setStream] = React.useState<Streaming>(null);
  const [selection, setSelection] = React.useState<Record<string, number>>({});
  const [quote, setQuote] = React.useState<string | null>(null);
  const [gate, setGate] = React.useState<{ required: boolean; quota: CompressionQuota | null }>({
    required: false,
    quota: null,
  });
  const [compressing, setCompressing] = React.useState(false);
  const [openArtifact, setOpenArtifact] = React.useState<string | null>(null);
  const [mentioned, setMentioned] = React.useState<{ id: string; artifact: ShownArtifact } | null>(null);
  const [memoryOn, setMemoryOn] = React.useState(opened?.chat.memory_enabled ?? true);
  const memoryChanged = React.useRef(false);
  const [loadedProjectId, setLoadedProjectId] = React.useState(opened?.chat.project_id);
  // The send path reads memory_enabled from the server, so a message sent right after the switch waits for it
  // to be saved.
  const memorySave = React.useRef<Promise<void>>(Promise.resolve());

  const messagesRef = React.useRef(messages);
  messagesRef.current = messages;
  const beforeRetry = React.useRef<Message[] | null>(null);
  const selectionRef = React.useRef(selection);
  selectionRef.current = selection;
  const textRef = React.useRef("");

  const composer = useComposer({
    onSubmit: () => ask({ kind: "submit" }),
    fixedModel: true,
    skillsEnabled: !loading,
    projectId: project?.routeProjectId ?? loadedProjectId,
  });
  const setComposerModel = composer.setModel;
  const restoreComposer = composer.restore;
  const setComposerWebSearch = composer.setWebSearch;
  textRef.current = composer.message;
  const messageEdit = useMessageEdit(composer, quote, setQuote);
  const { editing } = messageEdit;
  const resumeEdit = React.useRef(messageEdit.resume);
  resumeEdit.current = messageEdit.resume;
  const { branching, openBranch } = useOpenBranch();
  const streaming = stream !== null && stream.phase !== "error";
  const model = composer.model;

  React.useEffect(() => registerDraftRescue(() => textRef.current), []);
  React.useEffect(() => clearQuoted, []);
  useTabTitle(title === "New chat" ? null : title, "Chat");

  React.useEffect(
    () =>
      chatRenamed.listen(({ id, title }) => {
        if (id === chatId) setTitle(title);
      }),
    [chatId],
  );

  const focus = React.useSyncExternalStore(subscribePendingFocus, () => peekPendingFocus(chatId), () => null);
  const onFocusShown = React.useCallback(
    (row: HTMLElement | null) => {
      if (row && focus) {
        markSearchTerms(row, focus.terms)?.startContainer.parentElement?.scrollIntoView({ block: "center" });
      }
      if (focus?.openArtifact) setOpenArtifact(focus.openArtifact);
      clearPendingFocus();
    },
    [focus],
  );
  React.useEffect(() => clearSearchTerms, [chatId]);

  const send = React.useCallback(
    (request: TurnRequest, replaced: Message[] = []): boolean => {
      if (getChatStream(chatId)?.error instanceof MessageSaveError) {
        showError("Save this reply before sending another message.");
        return false;
      }
      const visible = visibleMessages(messagesRef.current, selectionRef.current);
      const shown = new Set(visible.map((m) => m.id));
      const hidden = messagesRef.current.filter((m) => m.variant_group && !shown.has(m.id));
      const userMessage = unsavedUserMessage(chatId, request);
      const started = startSendStream({
        chatId,
        history: withoutTurn(visible, replaced),
        request,
        userMessage,
        discard: replaced.length ? [] : hidden.map((m) => m.id),
        replaced,
        ready: memorySave.current,
      });
      if (!started) return false;

      setQuote(null);
      clearQuoted();
      clearSearchTerms();
      setMessages((prev) => [...prev, userMessage]);
      setStream({ content: "", activity: null, replaced });
      return true;
    },
    [chatId, showError],
  );

  function submitEdit(edited: Message, request: TurnRequest) {
    const shown = visibleMessages(messagesRef.current, selectionRef.current);
    const { before, turn, last } = splitAtEdited(shown, edited);
    if (!turn.length) return showError("This message is no longer in the chat.");
    if (last) {
      if (send(request, turn)) messageEdit.finish();
      return;
    }
    void openBranch(edited.id, async () => {
      await memorySave.current;
      const chat = await askInBranch(chatId, before, request);
      messageEdit.finish();
      return chat;
    });
  }

  function submit() {
    if (composer.isEmpty || streaming || loading || getChatStream(chatId)?.phase === "streaming") return;
    const typed = composer.message;
    const content = quote ? `${toBlockquote(quote)}\n\n${typed}`.trim() : typed;
    const { images, files, webSearch, skill, artifacts } = composer;
    const request = { content, model, images, files, webSearch, skill, artifacts };
    if (editing) submitEdit(editing, request);
    else if (send(request)) composer.reset();
  }

  React.useLayoutEffect(() => {
    const running = getChatStream(chatId);
    const lastModel = running?.kind === "send" ? running.request.model : lastModelOf(messagesRef.current);
    if (lastModel) setComposerModel(lastModel);
    if (running?.request.webSearch) setComposerWebSearch(true);
    const restoreRetried = () => {
      const before = beforeRetry.current;
      if (before) setMessages(before);
    };
    const sync = () => {
      const st = getChatStream(chatId);
      if (!st) return;

      if (st.phase === "streaming" || st.phase === "saving" || st.error instanceof MessageSaveError) {
        let phase: "streaming" | "saving" | "error" = "streaming";
        if (st.phase === "saving") phase = "saving";
        else if (st.phase === "error") phase = "error";

        setStream({
          content: st.content,
          activity: st.activity,
          thinkingSince: st.thinkingSince,
          phase,
          replaced: st.replaced,
          error: st.phase === "error" && st.error instanceof MessageSaveError ? st.error.message : undefined,
        });
        const um = st.userMessage;
        if (um) setMessages((prev) => (prev.some((m) => m.id === um.id) ? prev : [...prev, um]));
        return;
      }

      clearChatStream(chatId);
      setStream(null);

      if (st.phase === "done") {
        if (st.kind === "send" && st.saved) {
          const saved = st.saved;
          const localId = st.userMessage?.id;
          const gone = new Set([localId, ...st.discarded]);
          setMessages((prev) =>
            withNewVersion(
              prev.filter((m) => !gone.has(m.id) && !saved.some((s) => s.id === m.id)),
              st.replaced,
              saved,
            )
          );
          setSelection((prev) => showNewest(prev, saved));
        } else if (st.kind === "retry") {
          getMessages(chatId)
            .then((data) => {
              setMessages(data);
              const fresh = data.find((m) =>
                m.role === "assistant" && m.variant_group && m.content === st.retryResponse,
              );
              if (fresh) setSelection((prev) => showNewest(prev, [fresh]));
            })
            .catch((error: unknown) => {
              restoreRetried();
              setCopy("failed");
              showError(errorText(error, "Failed to load messages"));
            });
        }
        return;
      }

      if (st.kind === "retry") restoreRetried();
      const um = st.userMessage;
      if (um) {
        setMessages((prev) => prev.filter((m) => m.id !== um.id));
        const { content, skill, artifacts, images, files } = st.request;
        if (st.replaced.length) resumeEdit.current(st.replaced[0], st.request);
        else if (st.kind === "send") restoreComposer(content, skill, artifacts, images, files);
      }

      if (!(st.error instanceof StoppedError)) {
        showError(errorText(st.error, st.kind === "send" ? "Failed to send message" : "Failed to retry"));
      }
    };
    sync();
    return subscribeChatStream(chatId, sync);
  }, [chatId, showError, restoreComposer, setComposerModel, setComposerWebSearch]);

  const [attempt, setAttempt] = React.useState(0);
  React.useEffect(() => {
    let cancelled = false;
    loadChat(chatId).then(
      ({ messages: data, chat }) => {
        if (cancelled) return;
        const pending = getChatStream(chatId)?.userMessage;
        setMessages(
          pending && !data.some((message) => message.id === pending.id) ? [...data, pending] : data,
        );
        setTitle(chat.title);
        const lastModel = lastModelOf(data);
        if (lastModel) setComposerModel(lastModel);
        if (!memoryChanged.current) setMemoryOn(chat.memory_enabled);
        setLoadedProjectId(chat.project_id);
        setCopy("current");
      },
      (error: unknown) => {
        if (cancelled) return;
        if (statusOf(error) === 404) {
          setMissing(true);
          return;
        }
        showError(error instanceof Error ? error.message : "Failed to load messages");
        setCopy("failed");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [chatId, attempt, showError, setComposerModel]);

  const [asked, setAsked] = React.useState<Action | null>(null);
  const ask = (action: Action) => {
    if (copy === "current") return perform(action);
    setAsked(action);
    if (copy === "failed") {
      setCopy("loading");
      setAttempt((n) => n + 1);
    }
  };
  const perform = (action: Action) => {
    if (action.kind === "submit") submit();
    else if (action.kind === "retry") retry(action.messageId);
    else if (action.kind === "branch") branch(action.messageId);
    else answerQuestions(action.id, action.answer);
  };
  const performRef = React.useRef(perform);
  performRef.current = perform;
  React.useEffect(() => {
    if (!asked || copy === "loading") return;
    setAsked(null);
    if (copy === "current") performRef.current(asked);
  }, [asked, copy]);

  const refreshGate = React.useCallback(async () => {
    try {
      setGate(
        await getCompressionGate(chatId, visibleMessages(messagesRef.current, selectionRef.current), model),
      );
    } catch {
      setGate({ required: false, quota: null });
    }
  }, [chatId, model]);

  React.useEffect(() => {
    if (copy === "current" && !streaming) void refreshGate();
  }, [copy, streaming, messages.length, refreshGate]);

  const compress = async () => {
    setCompressing(true);
    try {
      const outcome = await compressChatNow(
        chatId,
        model,
        visibleMessages(messagesRef.current, selectionRef.current),
      );
      if (outcome !== "done") showError(COMPRESSION_FAILED[outcome]);
    } catch (error) {
      if (!(error instanceof StoppedError)) {
        showError("Couldn't condense this conversation. Please try again in a moment.");
      }
    } finally {
      await refreshGate();
      setCompressing(false);
    }
  };

  const retry = (messageId: string) => {
    if (streaming || getChatStream(chatId)?.phase === "streaming") return;

    const target = messagesRef.current.find((m) => m.id === messageId);
    if (!target || target.role !== "assistant") return;

    const shown = visibleMessages(messagesRef.current, selectionRef.current);
    const last = shown.findLast((m) => m.role === "assistant");
    if (!last) return;

    const sameMessage = last.id === target.id;
    const sameGroup = !!target.variant_group && last.variant_group === target.variant_group;
    if (!sameMessage && !sameGroup) return;

    const idx = shown.findIndex((m) =>
      m.id === messageId || (!!target.variant_group && m.variant_group === target.variant_group),
    );
    const history = idx >= 0 ? shown.slice(0, idx) : shown;
    const started = startRetryStream({
      chatId,
      assistantId: target.id,
      variantGroup: target.variant_group,
      model,
      history,
    });
    if (!started) return;

    beforeRetry.current = messagesRef.current;
    setStream({ content: "", activity: null });
    setMessages((prev) =>
      target.variant_group
        ? prev.filter((m) => m.variant_group !== target.variant_group)
        : prev.filter((m) => m.id !== messageId),
    );
  };

  const branch = (messageId: string) => {
    const shown = visibleMessages(messagesRef.current, selectionRef.current);
    const at = shown.findIndex((m) => m.id === messageId);
    if (at < 0) return;
    void openBranch(messageId, async () => {
      await memorySave.current;
      return (await branchChat(chatId, shown.slice(0, at + 1))).chat;
    });
  };

  const [savedSkills, setSavedSkills] = React.useState<Skill[]>([]);
  const [savingSkill, setSavingSkill] = React.useState<string | null>(null);
  const [savedHere, setSavedHere] = React.useState<ReadonlyMap<string, string>>(new Map());
  const [savingArtifact, setSavingArtifact] = React.useState<string | null>(null);
  const libraryPaths = project?.library.paths;
  const [cardImages, setCardImages] = React.useState<CardImages>(new Map());
  const replaced = stream?.replaced;
  const shown = React.useMemo(
    () => visibleMessages(replaced ? withoutTurn(messages, replaced) : messages, selection),
    [messages, replaced, selection],
  );
  const { data, artifacts, imageAddresses } = React.useMemo(
    () =>
      toViewData(
        shown,
        stream,
        { saved: savedSkills, saving: savingSkill },
        libraryPaths ? { paths: libraryPaths, savedHere, saving: savingArtifact } : undefined,
        cardImages,
      ),
    [
      shown,
      stream,
      savedSkills,
      savingSkill,
      libraryPaths,
      savedHere,
      savingArtifact,
      cardImages,
    ],
  );
  useCardImageLoader(imageAddresses, setCardImages);

  const hasSkillDrafts = data.some((m) => m.role === "assistant" && !!m.skills?.length);
  React.useEffect(() => {
    if (!hasSkillDrafts) return;
    const load = () => listSkills().then(setSavedSkills).catch(() => {});
    load();
    return skillsChanged.listen(load);
  }, [hasSkillDrafts]);

  const saveSkill = async (draft: SkillDraftData) => {
    const fields = {
      name: draft.name.trim(),
      description: draft.description.trim(),
      content: draft.content.trim(),
    };
    if (!skillFits(fields)) return showError("This skill is too long to save. Ask Karui to shorten it.");
    const { existing } = draftStatus(fields, savedSkills);
    const limit = SKILL_COUNT_LIMIT[isPaidTier(getUser()?.tier) ? "pro" : "free"];
    if (!existing && savedSkills.length >= limit) {
      return showError(
        `You can keep up to ${limit} skills. Delete one in Workspace to save this one.`,
      );
    }
    setSavingSkill(draft.id);
    try {
      const saved =
        await (existing ? updateSkill(existing.id, fields, existing.updatedAt) : createSkill(fields));
      setSavedSkills((all) => [...all.filter((s) => s.id !== saved.id), saved]);
      showSuccess(existing ? "Skill updated" : "Skill saved");
    } catch (error) {
      showError(error instanceof Error ? error.message : "Failed to save skill");
    } finally {
      setSavingSkill(null);
    }
  };

  const resolveCurrent = () => {
    if (!openArtifact) return undefined;
    if (mentioned?.id === openArtifact) return mentioned.artifact;
    return artifacts.get(openArtifact);
  };
  const current = resolveCurrent();
  const googleDocsExport = useGoogleDocsExport(openArtifact, current);
  useFollowNewVersions(current, setOpenArtifact);
  const enclave = useEnclave(model, streaming, { open: !!current, close: () => setOpenArtifact(null) });
  const sidePanelOpen = !!current || !!enclave?.panel.open;
  const closeSidePanel = () => {
    setOpenArtifact(null);
    enclave?.panel.onOpenChange(false);
  };

  const openMention = async ({ chatId: source, path, label, type }: ArtifactMention) => {
    const card = source === chatId
      ? [...artifacts.values()].find((a) => a.file?.path === path)?.file?.latestCard
      : undefined;
    if (card) return setOpenArtifact(card);
    const id = `mention:${source}:${path}`;
    try {
      const { reference, current } = await readReferencedArtifact({
        chatId: source,
        path,
        title: label,
        type,
      });
      if (!current) throw new Error("unavailable");
      setMentioned({
        id,
        artifact: { title: reference.title, type: reference.type, content: current.content, path },
      });
      setOpenArtifact(id);
    } catch {
      showError(`Couldn't open “${label}”.`);
    }
  };

  const openArtifactData = (a: ArtifactData) => {
    if (!a.library?.saved) return setOpenArtifact(a.id);
    closeSidePanel();
    project?.library.open(a.library.path);
  };

  const saveToLibrary = async (a: ArtifactData) => {
    const art = artifacts.get(a.id);
    const routeProjectId = project?.routeProjectId;
    if (!art || !routeProjectId) return;
    setSavingArtifact(a.id);
    try {
      const path = await saveArtifactToLibrary(routeProjectId, art);
      setSavedHere((saved) => new Map(saved).set(a.id, path));
      showSuccess("Saved to the Library");
    } catch (error) {
      showError(error instanceof Error && error.message ? error.message : "Couldn't save to the Library");
    } finally {
      setSavingArtifact(null);
    }
  };

  const self = library.chats.find((c) => c.id === chatId) ?? {
    id: chatId,
    title: title || "New chat",
    starred: false,
  };
  const libraryEntry = library.raw.chats.find((c) => c.id === chatId);
  const projectId = libraryEntry ? libraryEntry.project_id : loadedProjectId;
  const projectName = library.raw.projects.find((p) => p.id === projectId)?.name ?? null;

  const routeProjectId = project?.routeProjectId ?? null;
  React.useEffect(() => {
    if (copy !== "current" || missing || streaming) return;
    const actual = projectId ?? null;
    if (actual !== routeProjectId) {
      router.replace(actual ? `/projects/${actual}/${chatId}` : `/chat/${chatId}`);
    }
  }, [copy, missing, streaming, projectId, routeProjectId, chatId, router]);

  const onSidePanelOpen = project?.onSidePanelOpen;
  React.useEffect(() => {
    onSidePanelOpen?.(sidePanelOpen);
  }, [onSidePanelOpen, sidePanelOpen]);
  React.useEffect(() => () => onSidePanelOpen?.(false), [onSidePanelOpen]);

  const toggleMemory = () => {
    const next = !memoryOn;
    memoryChanged.current = true;
    setMemoryOn(next);
    memorySave.current = setChatMemory(chatId, next).then(
      () => {},
      () => {
        setMemoryOn(!next);
        showError("Couldn't change memory for this chat");
      },
    );
  };
  const blocked = gate.quota !== null && !gate.quota.available;

  const [dismissedQuestions, setDismissedQuestions] = React.useState<string | null>(null);
  const asking = loading ? null : pendingQuestions(data, dismissedQuestions);
  const answerQuestions = (id: string, answer: string) => {
    if (asking?.id !== id) restoreComposer(answer);
    else if (send({ content: answer, model, images: [], files: [], webSearch: composer.webSearch })) {
      setDismissedQuestions(id);
    }
  };

  const lastQuestion = data.findLast((m) => m.role === "user");
  const { index: shownVersion = 1, total: versions = 1 } = lastQuestion?.variant ?? {};

  if (missing) notFound();

  return (
    <div className="relative flex min-h-0 flex-1 flex-col" {...composer.drop.dropHandlers}>
      <DropOverlay active={composer.drop.isDragging} note={composer.props.attachNote} />
      <ChatView
        loading={loading}
        title={title || "New chat"}
        starred={self.starred}
        enclave={enclave}
        messages={loading ? [] : data}
        composer={{
          ...composer.props,
          sending: streaming || loading || asked !== null || branching !== null,
          editing: editing
            ? {
              id: editing.id,
              inNewChat: !splitAtEdited(shown, editing).last,
              onCancel: messageEdit.finish,
            }
            : undefined,
          onStop: streaming && stream?.phase !== "saving" ? () => stopChatStream(chatId) : undefined,
          memory: composer.memoryAvailable && !projectId
            ? { on: memoryOn, onToggle: toggleMemory }
            : undefined,
          project: { name: projectName, onPick: () => library.actions?.onMoveChat(self) },
          quote,
          onClearQuote: () => {
            setQuote(null);
            clearQuoted();
          },
        }}
        gate={gate.required && !editing
          ? {
              blockedUntil: blocked ? (resetTime(gate.quota?.resetAt) ?? "the next reset") : null,
              compressing,
              onCompress: compress,
            }
          : null}
        chatActions={{
          onStar: () => library.actions?.onStarChat(self),
          onRename: (t) => library.actions?.onRenameChat(self, t),
          onMove: () => library.actions?.onMoveChat(self),
          onDelete: () => library.actions?.onDeleteChat(self),
        }}
        onQuote={(text) => {
          const sel = window.getSelection();
          clearQuoted();
          if (sel?.rangeCount) markQuoted(sel.getRangeAt(0));
          setQuote(text);
        }}
        onEdit={(messageId) => {
          const message = messages.find((m) => m.id === messageId);
          clearQuoted();
          if (message) void messageEdit.edit(message);
        }}
        canEdit={(messageId) =>
          !stream && !branching && !(gate.required && messageId === lastQuestion?.id)}
        onBranch={(messageId) => ask({ kind: "branch", messageId })}
        branching={branching}
        // An answer belongs to the question saved before it, so only the newest version can get another.
        onRetry={streaming || shownVersion < versions ? undefined : (messageId) => {
          if (messageId !== "streaming" || !startSaveStream(chatId)) ask({ kind: "retry", messageId });
        }}
        onVariant={(id, dir) => {
          setSelection((prev) => selectVersion(shown, prev, id, dir));
          void invalidateSummaryForMessage(chatId, id, messages)
            .catch(() => {})
            .then(refreshGate);
        }}
        project={
          project && {
            ...project.header,
            onTogglePanel: sidePanelOpen ? closeSidePanel : project.header.onTogglePanel,
          }
        }
        focusMessageId={copy !== "loading" || data.some((m) => m.id === focus?.messageId)
          ? focus?.messageId
          : undefined}
        onFocusShown={onFocusShown}
        onOpenArtifact={openArtifactData}
        onOpenMention={(mention) => void openMention(mention)}
        onDownloadArtifact={(a) => {
          const art = artifacts.get(a.id);
          if (art) downloadArtifact(art);
        }}
        onSaveArtifact={project ? (a) => void saveToLibrary(a) : undefined}
        onSaveSkill={(d) => void saveSkill(d)}
        questions={asking && !editing
          ? {
            ...asking,
            onAnswer: (answer) => ask({ kind: "answer", id: asking.id, answer }),
            onSkip: () => setDismissedQuestions(asking.id),
          }
          : null}
        artifactPanel={{
          ...artifactPanelOf(openArtifact, current, () => setOpenArtifact(null)),
          ...googleDocsExport,
        }}
      />
    </div>
  );
}
