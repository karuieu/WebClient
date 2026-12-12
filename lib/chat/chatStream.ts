// Keep one stream per chat outside component lifetimes so navigation does not interrupt generation or persistence.

import { onSessionCleared } from "@/lib/account/session";
import {
  sendMessage,
  retryMessage,
  MessageSaveError,
  setChatBrief,
  type Message,
} from "@/lib/chat/chat";
import type { ModelType } from "@/lib/models/catalog";
import { type HistoryMessage } from "@/lib/messages/conversation";
import { maybeAutoMemory } from "@/lib/chat/memory";
import { packMessageContent, type ChatImage, type ChatTextFile } from "@/lib/messages/vision";
import { applyChatTitle, fallbackTitleChat, getChatTitleMode } from "@/lib/chat/chatTitle";
import { throwIfStopped } from "@/lib/core/errors";
import { thinkingSince } from "@/lib/messages/streamTags";
import { type AnswerActivity } from "@/lib/chat/answerTools";
import type { SkillReference } from "@/lib/messages/skillInvocation";
import type { ArtifactReference } from "@/lib/messages/artifactReference";

type StreamPhase = "streaming" | "saving" | "done" | "error";

interface ChatStreamState {
  phase: StreamPhase;
  kind: "send" | "retry";
  userMessage: Message | null;
  request: { content: string; model: ModelType; webSearch: boolean; images: ChatImage[]; files: ChatTextFile[]; skill?: SkillReference; artifacts?: ArtifactReference[] };
  content: string;
  activity: AnswerActivity | null;
  thinkingSince: number | null;

  saved: Message[] | null;
  retryResponse: string | null;
  discarded: string[];
  error: unknown;
}

const streams = new Map<string, ChatStreamState>();
const controllers = new Map<string, AbortController>();

// The turn keeps its lock until in-flight work finishes, even after Stop.
export function stopChatStream(chatId: string): void {
  controllers.get(chatId)?.abort();
}

function startController(chatId: string): AbortSignal {
  const controller = new AbortController();
  controllers.set(chatId, controller);
  return controller.signal;
}
const listeners = new Map<string, Set<() => void>>();

// A stream holds the prompt, its attachments and the decrypted answer, so sign-out stops it and drops it.
onSessionCleared(() => {
  for (const controller of controllers.values()) controller.abort();
  controllers.clear();
  streams.clear();
  listeners.clear();
});

function notify(chatId: string) {
  listeners.get(chatId)?.forEach((fn) => fn());
}

export function getChatStream(chatId: string): ChatStreamState | null {
  return streams.get(chatId) ?? null;
}

export function clearChatStream(chatId: string): void {
  streams.delete(chatId);
}

export function subscribeChatStream(chatId: string, fn: () => void): () => void {
  let set = listeners.get(chatId);
  if (!set) {
    set = new Set();
    listeners.set(chatId, set);
  }
  set.add(fn);
  return () => {
    set.delete(fn);
    if (set.size === 0) listeners.delete(chatId);
  };
}

/** The user's message as the screen shows it until the server has saved it. */
export function unsavedUserMessage(
  chatId: string,
  { content, model, images, files, skill, artifacts }: { content: string; model: ModelType; images: ChatImage[]; files: ChatTextFile[]; skill?: SkillReference; artifacts?: ArtifactReference[] },
): Message {
  return {
    id: Date.now().toString(),
    chat_id: chatId,
    tokens: 0,
    role: "user",
    content: packMessageContent(content, images, files, skill, artifacts),
    model,
    created_at: new Date().toISOString(),
    pinned: false,
  };
}

export function startSendStream(opts: {
  chatId: string;
  content: string;
  model: ModelType;
  history: HistoryMessage[];
  webSearch: boolean;
  userMessage: Message;
  images?: ChatImage[];
  files?: ChatTextFile[];
  skill?: SkillReference;
  artifacts?: ArtifactReference[];
  discard?: string[];
  ready?: Promise<void>;
}): boolean {
  const { chatId } = opts;
  if (controllers.has(chatId) || streams.get(chatId)?.error instanceof MessageSaveError) return false;
  const state: ChatStreamState = {
    phase: "streaming",
    kind: "send",
    userMessage: opts.userMessage,
    request: { content: opts.content, model: opts.model, webSearch: opts.webSearch, images: opts.images ?? [], files: opts.files ?? [], ...(opts.skill ? { skill: opts.skill } : {}), ...(opts.artifacts?.length ? { artifacts: opts.artifacts } : {}) },
    content: "",
    activity: null,
    thinkingSince: null,
    saved: null,
    retryResponse: null,
    discarded: opts.discard ?? [],
    error: null,
  };
  streams.set(chatId, state);

  const isFirstMessage = opts.history.length === 0;
  const imageNames = (opts.images ?? []).map((i) => i.name);
  const wantAiTitle = isFirstMessage && getChatTitleMode() === "ai";
  let titleCaptured = false;
  const signal = startController(chatId);

  void (async () => {
    try {
      await opts.ready;
      throwIfStopped(signal);
      if (isFirstMessage && !wantAiTitle) {
        void fallbackTitleChat(chatId, opts.content, imageNames);
      }
      const saved = await sendMessage(
        chatId,
        opts.content,
        opts.model,
        opts.history,
        (token) => {
          state.activity = null;
          state.content += token;
          state.thinkingSince = thinkingSince(state.content, state.thinkingSince);
          notify(chatId);
        },
        opts.webSearch,
        (activity) => {
          state.activity = activity;
          notify(chatId);
        },
        opts.images ?? [],
        opts.files ?? [],
        wantAiTitle
          ? (title) => {
              titleCaptured = true;
              void applyChatTitle(chatId, title);
            }
          : undefined,
        signal,
        opts.discard ?? [],
        opts.skill,
        opts.artifacts,
      );
      if (wantAiTitle && !titleCaptured) {
        void fallbackTitleChat(chatId, opts.content, imageNames);
      }
      state.phase = "done";
      state.saved = saved;
      state.discarded = opts.discard ?? [];
      // Notify the sidebar even when the chat window is unmounted.
      window.dispatchEvent(new CustomEvent("karui-reload-chats"));
      if (!signal.aborted) void maybeAutoMemory(chatId, saved.find((message) => message.role === "assistant")?.content ?? "", setChatBrief);
    } catch (error) {
      state.phase = "error";
      state.error = error;
      if (error instanceof MessageSaveError) state.content = error.messages.find((message) => message.role === "assistant")?.content ?? state.content;
    }
    controllers.delete(chatId);
    notify(chatId);
  })();
  return true;
}

export function startRetryStream(opts: {
  chatId: string;
  assistantId: string;
  variantGroup: string | undefined;
  model: ModelType;
  history: HistoryMessage[];
}): boolean {
  const { chatId } = opts;
  if (controllers.has(chatId) || streams.get(chatId)?.error instanceof MessageSaveError) return false;
  const state: ChatStreamState = {
    phase: "streaming",
    kind: "retry",
    userMessage: null,
    request: { content: "", model: opts.model, webSearch: false, images: [], files: [] },
    content: "",
    activity: null,
    thinkingSince: null,
    saved: null,
    retryResponse: null,
    discarded: [],
    error: null,
  };
  streams.set(chatId, state);
  const signal = startController(chatId);

  void (async () => {
    try {
      const response = await retryMessage(
        chatId,
        opts.assistantId,
        opts.variantGroup,
        opts.model,
        opts.history,
        (token) => {
          state.content += token;
          state.thinkingSince = thinkingSince(state.content, state.thinkingSince);
          notify(chatId);
        },
        signal
      );
      state.phase = "done";
      state.retryResponse = response;
    } catch (error) {
      state.phase = "error";
      state.error = error;
      if (error instanceof MessageSaveError) state.content = error.messages.find((message) => message.role === "assistant")?.content ?? state.content;
    }
    controllers.delete(chatId);
    notify(chatId);
  })();
  return true;
}

export function startSaveStream(chatId: string): boolean {
  const state = streams.get(chatId);
  const error = state?.error;
  if (!state || !(error instanceof MessageSaveError) || controllers.has(chatId)) return false;
  startController(chatId);
  state.phase = "saving";
  notify(chatId);
  void error.retry().then((saved) => {
    if (state.kind === "send") state.saved = saved;
    else state.retryResponse = saved.find((message) => message.role === "assistant")?.content ?? state.content;
    state.error = null;
    state.phase = "done";
    window.dispatchEvent(new CustomEvent("karui-reload-chats"));
  }).catch(() => { state.phase = "error"; }).finally(() => {
    controllers.delete(chatId);
    notify(chatId);
  });
  return true;
}
