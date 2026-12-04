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
  MessageSaveError,
  NotFoundError,
  readReferencedArtifact,
  setChatMemory,
  type Message,
  type ModelType,
} from "@/lib/chat/chat";
import type { CompressionOutcome, CompressionQuota } from "@/lib/chat/compression";
import { visibleMessages } from "@/lib/messages/conversation";
import { StoppedError } from "@/lib/core/errors";
import { clearChatStream, getChatStream, startRetryStream, startSaveStream, startSendStream, stopChatStream, subscribeChatStream, unsavedUserMessage } from "@/lib/chat/chatStream";
import { prewarmProvider } from "@/lib/chat/inference";
import { openedChat } from "@/lib/chat/openedChats";
import { registerDraftRescue } from "@/lib/ui/draftRescue";
import { clearQuoted, markQuoted } from "@/lib/messages/quotedHighlight";
import { clearPendingFocus, peekPendingFocus, subscribePendingFocus } from "@/lib/search/searchFocus";
import { clearSearchTerms, markSearchTerms } from "@/lib/search/searchHighlight";
import { type ChatImage, type ChatTextFile } from "@/lib/messages/vision";
import type { SkillReference } from "@/lib/messages/skillInvocation";
import type { ArtifactReference } from "@/lib/messages/artifactReference";
import { downloadArtifact } from "@/lib/artifacts/artifacts";
import { saveArtifactToLibrary } from "@/lib/projects/projectFiles";
import { toBlockquote } from "@/lib/messages/messageBlocks";
import { getUser } from "@/lib/account/session";
import {
  createSkill,
  draftStatus,
  listSkills,
  SKILL_COUNT_LIMIT,
  skillFits,
  SKILLS_UPDATED_EVENT,
  updateSkill,
  type Skill,
} from "@/lib/chat/skills";
import type { ArtifactData, ArtifactMention, SkillDraftData } from "@/components/app/chat/Messages";
import { useTabTitle } from "@/lib/ui/tabTitle";
import { useToast } from "@/components/Toast";
import { ChatView, type HeaderProject } from "@/components/app/chat/ChatView";
import { DropOverlay } from "@/components/app/DropOverlay";
import { useComposer } from "@/components/wired/useComposer";
import { LibraryContext } from "@/components/wired/useLibrary";
import { artifactPanelOf, errorText, pendingQuestions, resetTime, toViewData, useEnclave, useFollowNewVersions, type CardImages, type ShownArtifact, type Streaming } from "@/components/wired/messageView";
import { useCardImageLoader } from "@/components/wired/useCardImages";
import type { ProjectLibrary } from "@/components/wired/ProjectScreen";
import { useGoogleDocsExport } from "@/components/wired/useGoogleDocsExport";

const COMPRESSION_FAILED: Record<Exclude<CompressionOutcome, "done">, string> = {
  nothing: "There's nothing left to condense in this conversation.",
  quota: "You've used up condensing for now. Please try again after the limit resets.",
  unavailable: "Couldn't condense this conversation right now. Please try again in a moment.",
};

export type ChatInProject = {
  routeProjectId: string;
  header: HeaderProject;
  library: ProjectLibrary;
  onSidePanelOpen: (open: boolean) => void;
};

type Action = { kind: "submit" } | { kind: "retry"; messageId: string } | { kind: "answer"; id: string; answer: string };

function lastModelOf(messages: Message[]): string | undefined {
  return messages.findLast((m) => m.role === "assistant" && m.model)?.model;
}

export function ChatScreen({ chatId, project }: { chatId: string; project?: ChatInProject }): React.JSX.Element {
  const router = useRouter();
  const { showError, showSuccess } = useToast();
  const library = React.useContext(LibraryContext);

  // A chat opened before in this tab shows at once; the server's copy replaces it before anything is sent or saved.
  const [opened] = React.useState(() => openedChat(chatId));
  const [messages, setMessages] = React.useState<Message[]>(opened?.messages ?? []);
  const [title, setTitle] = React.useState(opened?.chat.title ?? "");
  const [copy, setCopy] = React.useState<"loading" | "current" | "failed">("loading");
  const loading = copy === "loading" && !opened;
  const [missing, setMissing] = React.useState(false);
  const [stream, setStream] = React.useState<Streaming>(null);
  const [selection, setSelection] = React.useState<Record<string, number>>({});
  const [quote, setQuote] = React.useState<string | null>(null);
  const [gate, setGate] = React.useState<{ required: boolean; quota: CompressionQuota | null }>({ required: false, quota: null });
  const [compressing, setCompressing] = React.useState(false);
  const [openArtifact, setOpenArtifact] = React.useState<string | null>(null);
  const [mentioned, setMentioned] = React.useState<{ id: string; artifact: ShownArtifact } | null>(null);
  const [memoryOn, setMemoryOn] = React.useState(opened?.chat.memory_enabled ?? true);
  const memoryChanged = React.useRef(false);
  const [loadedProjectId, setLoadedProjectId] = React.useState(opened?.chat.project_id);
  // The send path reads memory_enabled from the server, so a message sent right
  // after the switch waits for it to be saved.
  const memorySave = React.useRef<Promise<void>>(Promise.resolve());

  const messagesRef = React.useRef(messages);
  messagesRef.current = messages;
  const selectionRef = React.useRef(selection);
  selectionRef.current = selection;
  const textRef = React.useRef("");

  const composer = useComposer({ onSubmit: () => ask({ kind: "submit" }), fixedModel: true, skillsEnabled: !loading, projectId: project?.routeProjectId ?? loadedProjectId });
  const setComposerModel = composer.setModel;
  const restoreComposer = composer.restore;
  const setComposerWebSearch = composer.setWebSearch;
  textRef.current = composer.message;
  const streaming = stream !== null && stream.phase !== "error";
  const model = composer.model as ModelType;

  React.useEffect(() => prewarmProvider(model), [model]);
  React.useEffect(() => registerDraftRescue(() => textRef.current), []);
  React.useEffect(() => clearQuoted, []);
  useTabTitle(title === "New chat" ? null : title, "Chat");

  React.useEffect(() => {
    const onRenamed = (e: Event) => {
      const { id, title } = (e as CustomEvent<{ id: string; title: string }>).detail;
      if (id === chatId) setTitle(title);
    };
    window.addEventListener("karui-chat-renamed", onRenamed);
    return () => window.removeEventListener("karui-chat-renamed", onRenamed);
  }, [chatId]);

  const focus = React.useSyncExternalStore(subscribePendingFocus, () => peekPendingFocus(chatId), () => null);
  const onFocusShown = React.useCallback(
    (row: HTMLElement | null) => {
      if (row && focus) markSearchTerms(row, focus.terms)?.startContainer.parentElement?.scrollIntoView({ block: "center" });
      if (focus?.openArtifact) setOpenArtifact(focus.openArtifact);
      clearPendingFocus();
    },
    [focus],
  );
  React.useEffect(() => clearSearchTerms, [chatId]);

  const send = React.useCallback(
    (content: string, model: ModelType, images: ChatImage[], files: ChatTextFile[], webSearch: boolean, skill?: SkillReference, artifacts?: ArtifactReference[]): boolean => {
      if (getChatStream(chatId)?.error instanceof MessageSaveError) {
        showError("Save this reply before sending another message.");
        return false;
      }
      const history = visibleMessages(messagesRef.current, selectionRef.current);

      const shown = new Set(history.map((m) => m.id));
      const discard = messagesRef.current.filter((m) => m.variant_group && !shown.has(m.id)).map((m) => m.id);
      const userMessage = unsavedUserMessage(chatId, { content, model, images, files, skill, artifacts });
      if (!startSendStream({ chatId, content, model, history, webSearch, userMessage, images, files, skill, artifacts, discard, ready: memorySave.current })) return false;
      setQuote(null);
      clearQuoted();
      clearSearchTerms();
      setMessages((prev) => [...prev, userMessage]);
      setStream({ content: "", activity: null });
      return true;
    },
    [chatId, showError],
  );

  function submit() {
    if (composer.isEmpty || streaming || loading || getChatStream(chatId)?.phase === "streaming") return;
    const typed = composer.message;
    const content = quote ? `${toBlockquote(quote)}\n\n${typed}`.trim() : typed;
    const { images, files, webSearch } = composer;
    if (send(content, model, images, files, webSearch, composer.skill, composer.artifacts)) composer.reset();
  }

  // A layout effect, so a first message sent from /new is on screen from the first frame.
  React.useLayoutEffect(() => {
    const running = getChatStream(chatId);
    const lastModel = running?.kind === "send" ? running.request.model : lastModelOf(messagesRef.current);
    if (lastModel) setComposerModel(lastModel);
    if (running?.request.webSearch) setComposerWebSearch(true);
    const sync = () => {
      const st = getChatStream(chatId);
      if (!st) return;
      if (st.phase === "streaming" || st.phase === "saving" || st.error instanceof MessageSaveError) {
        const phase = st.phase === "saving" ? "saving" : st.phase === "error" ? "error" : "streaming";
        setStream({
          content: st.content, activity: st.activity, thinkingSince: st.thinkingSince, phase,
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
          setMessages((prev) => [...prev.filter((m) => !gone.has(m.id) && !saved.some((s) => s.id === m.id)), ...saved]);
        } else if (st.kind === "retry") {
          getMessages(chatId)
            .then((data) => {
              setMessages(data);
              const fresh = data.find((m) => m.role === "assistant" && m.variant_group && m.content === st.retryResponse);
              const group = fresh?.variant_group;
              if (group) setSelection((prev) => ({ ...prev, [group]: data.filter((m) => m.variant_group === group).length - 1 }));
            })
            .catch(() => {});
        }
        return;
      }

      const um = st.userMessage;
      if (um) {
        setMessages((prev) => prev.filter((m) => m.id !== um.id));
        const { content, skill, artifacts, images, files } = st.request;
        if (st.kind === "send") restoreComposer(content, skill, artifacts, images, files);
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
        setMessages(pending && !data.some((message) => message.id === pending.id) ? [...data, pending] : data);
        setTitle(chat.title);
        const lastModel = lastModelOf(data);
        if (lastModel) setComposerModel(lastModel);
        if (!memoryChanged.current) setMemoryOn(chat.memory_enabled);
        setLoadedProjectId(chat.project_id);
        setCopy("current");
      },
      (error: unknown) => {
        if (cancelled) return;
        if (error instanceof NotFoundError) {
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

  // What the user asked for while the screen still showed this tab's own copy; it waits for the server's.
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
      setGate(await getCompressionGate(chatId, visibleMessages(messagesRef.current, selectionRef.current), model));
    } catch {
      setGate({ required: false, quota: null });
    }
  }, [chatId, model]);

  React.useEffect(() => {
    if (copy === "current" && !streaming) void refreshGate();
  }, [copy, streaming, messages.length, refreshGate]);

  const retry = (messageId: string) => {
    if (streaming || getChatStream(chatId)?.phase === "streaming") return;
    const target = messagesRef.current.find((m) => m.id === messageId);
    if (!target || target.role !== "assistant") return;
    const shown = visibleMessages(messagesRef.current, selectionRef.current);
    const last = shown.findLast((m) => m.role === "assistant");
    if (!last || (last.id !== target.id && (!target.variant_group || last.variant_group !== target.variant_group))) return;
    const idx = shown.findIndex((m) => m.id === messageId || (!!target.variant_group && m.variant_group === target.variant_group));
    const history = idx >= 0 ? shown.slice(0, idx) : shown;
    if (!startRetryStream({ chatId, assistantId: target.id, variantGroup: target.variant_group, model, history })) return;
    setStream({ content: "", activity: null });
    setMessages((prev) =>
      target.variant_group ? prev.filter((m) => m.variant_group !== target.variant_group) : prev.filter((m) => m.id !== messageId),
    );
  };

  const [savedSkills, setSavedSkills] = React.useState<Skill[]>([]);
  const [savingSkill, setSavingSkill] = React.useState<string | null>(null);
  const [savedHere, setSavedHere] = React.useState<ReadonlyMap<string, string>>(new Map());
  const [savingArtifact, setSavingArtifact] = React.useState<string | null>(null);
  const libraryPaths = project?.library.paths;
  const [cardImages, setCardImages] = React.useState<CardImages>(new Map());
  const { data, artifacts, imageAddresses } = React.useMemo(
    () =>
      toViewData(
        visibleMessages(messages, selection),
        stream,
        { saved: savedSkills, saving: savingSkill },
        libraryPaths ? { paths: libraryPaths, savedHere, saving: savingArtifact } : undefined,
        cardImages,
      ),
    [messages, selection, stream, savedSkills, savingSkill, libraryPaths, savedHere, savingArtifact, cardImages],
  );
  useCardImageLoader(imageAddresses, setCardImages);

  // Saved skills are only needed to label drafted ones, so a chat without drafts never loads them.
  const hasSkillDrafts = data.some((m) => m.role === "assistant" && !!m.skills?.length);
  React.useEffect(() => {
    if (!hasSkillDrafts) return;
    const load = () => listSkills().then(setSavedSkills).catch(() => {});
    load();
    window.addEventListener(SKILLS_UPDATED_EVENT, load);
    return () => window.removeEventListener(SKILLS_UPDATED_EVENT, load);
  }, [hasSkillDrafts]);

  const saveSkill = async (draft: SkillDraftData) => {
    const fields = { name: draft.name.trim(), description: draft.description.trim(), content: draft.content.trim() };
    if (!skillFits(fields)) return showError("This skill is too long to save. Ask Karui to shorten it.");
    const { existing } = draftStatus(fields, savedSkills);
    const limit = SKILL_COUNT_LIMIT[isPaidTier(getUser()?.tier) ? "pro" : "free"];
    if (!existing && savedSkills.length >= limit) return showError(`You can keep up to ${limit} skills. Delete one in Workspace to save this one.`);
    setSavingSkill(draft.id);
    try {
      const saved = await (existing ? updateSkill(existing.id, fields, existing.updatedAt) : createSkill(fields));
      setSavedSkills((all) => [...all.filter((s) => s.id !== saved.id), saved]);
      showSuccess(existing ? "Skill updated" : "Skill saved");
    } catch (error) {
      showError(error instanceof Error ? error.message : "Failed to save skill");
    } finally {
      setSavingSkill(null);
    }
  };

  const current = openArtifact ? (mentioned?.id === openArtifact ? mentioned.artifact : artifacts.get(openArtifact)) : undefined;
  const googleDocsExport = useGoogleDocsExport(openArtifact, current);
  useFollowNewVersions(current, setOpenArtifact);
  const enclave = useEnclave(model, streaming, { open: !!current, close: () => setOpenArtifact(null) });
  const sidePanelOpen = !!current || !!enclave?.panel.open;
  const closeSidePanel = () => {
    setOpenArtifact(null);
    enclave?.panel.onOpenChange(false);
  };

  // An artifact of this chat opens at its latest card, with its versions; one from elsewhere opens as read now.
  const openMention = async ({ chatId: source, path, label, type }: ArtifactMention) => {
    const card = source === chatId ? [...artifacts.values()].find((a) => a.file?.path === path)?.file?.latestCard : undefined;
    if (card) return setOpenArtifact(card);
    const id = `mention:${source}:${path}`;
    try {
      const { reference, current } = await readReferencedArtifact({ chatId: source, path, title: label, type });
      if (!current) throw new Error("unavailable");
      setMentioned({ id, artifact: { title: reference.title, type: reference.type, content: current.content, path } });
      setOpenArtifact(id);
    } catch {
      showError(`Couldn't open “${label}”.`);
    }
  };

  // An artifact in the Library opens there, at its latest version; one that isn't opens from the message.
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

  const self = library.chats.find((c) => c.id === chatId) ?? { id: chatId, title: title || "New chat", starred: false };
  const libraryEntry = library.raw.chats.find((c) => c.id === chatId);
  const projectId = libraryEntry ? libraryEntry.project_id : loadedProjectId;
  const projectName = library.raw.projects.find((p) => p.id === projectId)?.name ?? null;

  // Redirect moved project chats to their current workspace only after streaming ends.
  const routeProjectId = project?.routeProjectId ?? null;
  React.useEffect(() => {
    if (copy !== "current" || missing || streaming) return;
    const actual = projectId ?? null;
    if (actual !== routeProjectId) router.replace(actual ? `/projects/${actual}/${chatId}` : `/chat/${chatId}`);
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
    // The server's copy may already have an answer to them from another device.
    if (asking?.id !== id) restoreComposer(answer);
    else if (send(answer, model, [], [], composer.webSearch)) setDismissedQuestions(id);
  };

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
          sending: streaming || loading || asked !== null,
          onStop: streaming && stream?.phase !== "saving" ? () => stopChatStream(chatId) : undefined,
          // Project chats have no user memory.
          memory: composer.memoryAvailable && !projectId ? { on: memoryOn, onToggle: toggleMemory } : undefined,
          project: { name: projectName, onPick: () => library.actions?.onMoveChat(self) },
          quote,
          onClearQuote: () => {
            setQuote(null);
            clearQuoted();
          },
        }}
        gate={
          gate.required
            ? {
                blockedUntil: blocked ? (resetTime(gate.quota?.resetAt) ?? "the next reset") : null,
                compressing,
                onCompress: async () => {
                  setCompressing(true);
                  try {
                    const outcome = await compressChatNow(chatId, model, visibleMessages(messagesRef.current, selectionRef.current));
                    if (outcome !== "done") showError(COMPRESSION_FAILED[outcome]);
                  } catch (error) {
                    if (!(error instanceof StoppedError)) showError("Couldn't condense this conversation. Please try again in a moment.");
                  } finally {
                    await refreshGate();
                    setCompressing(false);
                  }
                },
              }
            : null
        }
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
        onRetry={
          streaming
            ? undefined
            : (messageId) => {
                // An answer that wasn't saved is compared with the server's copy on its own.
                if (messageId !== "streaming" || !startSaveStream(chatId)) ask({ kind: "retry", messageId });
              }
        }
        onVariant={(id, dir) => {
          const group = messages.find((m) => m.id === id)?.variant_group;
          if (!group) return;
          const total = messages.filter((m) => m.variant_group === group).length;
          setSelection((prev) => ({ ...prev, [group]: Math.min(total - 1, Math.max(0, (prev[group] ?? total - 1) + dir)) }));
          void invalidateSummaryForMessage(chatId, id)
            .catch(() => {})
            .then(refreshGate);
        }}
        project={project && { ...project.header, onTogglePanel: sidePanelOpen ? closeSidePanel : project.header.onTogglePanel }}
        // This tab's copy may be older than the message; then the jump waits for the server's.
        focusMessageId={copy !== "loading" || data.some((m) => m.id === focus?.messageId) ? focus?.messageId : undefined}
        onFocusShown={onFocusShown}
        onOpenArtifact={openArtifactData}
        onOpenMention={(mention) => void openMention(mention)}
        onDownloadArtifact={(a) => {
          const art = artifacts.get(a.id);
          if (art) downloadArtifact(art);
        }}
        onSaveArtifact={project ? (a) => void saveToLibrary(a) : undefined}
        onSaveSkill={(d) => void saveSkill(d)}
        questions={
          asking && {
            ...asking,
            onAnswer: (answer) => ask({ kind: "answer", id: asking.id, answer }),
            onSkip: () => setDismissedQuestions(asking.id),
          }
        }
        artifactPanel={{ ...artifactPanelOf(openArtifact, current, () => setOpenArtifact(null)), ...googleDocsExport }}
      />
    </div>
  );
}
