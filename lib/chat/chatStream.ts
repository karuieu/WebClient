import { onSessionCleared } from "@/lib/account/session";
import {
  type Message,
  MessageSaveError,
  retryMessage,
  type RetryTarget,
  sendMessage,
  setChatBrief,
  type TurnRequest,
} from "@/lib/chat/chat";
import { type HistoryMessage } from "@/lib/messages/conversation";
import { maybeAutoMemory } from "@/lib/chat/memory";
import { packMessageContent } from "@/lib/messages/vision";
import { applyChatTitle, fallbackTitleChat, getChatTitleMode } from "@/lib/chat/chatTitle";
import { throwIfStopped } from "@/lib/core/errors";
import { chatsChanged } from "@/lib/core/events";
import { thinkingSince } from "@/lib/messages/streamTags";
import { type AnswerActivity } from "@/lib/chat/answerTools";

// Keep one stream per chat outside component lifetimes so navigation does not interrupt generation or
// persistence.

type StreamPhase = "streaming" | "saving" | "done" | "error";

interface ChatStreamState {
  phase: StreamPhase;
  kind: "send" | "retry";
  userMessage: Message | null;
  request: TurnRequest;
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
const listeners = new Map<string, Set<() => void>>();

// The turn keeps its lock until in-flight work finishes, even after Stop.
export function stopChatStream(chatId: string): void {
  controllers.get(chatId)?.abort();
}

function startController(chatId: string): AbortSignal {
  const controller = new AbortController();
  controllers.set(chatId, controller);
  return controller.signal;
}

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

// Every redraw parses the whole answer again, which for a long one takes longer than the next token.
const REDRAW_EVERY_MS = 50;
const redraws = new Set<string>();

function notifySoon(chatId: string) {
  if (redraws.has(chatId)) return;
  redraws.add(chatId);
  setTimeout(() => {
    redraws.delete(chatId);
    notify(chatId);
  }, REDRAW_EVERY_MS);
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

export function unsavedUserMessage(
  chatId: string,
  { content, model, images, files, skill, artifacts }: TurnRequest,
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

function canStartStream(chatId: string): boolean {
  return !controllers.has(chatId) && !(streams.get(chatId)?.error instanceof MessageSaveError);
}

function assistantContentOf(messages: Message[]): string | undefined {
  return messages.find((message) => message.role === "assistant")?.content;
}

function recordStreamError(state: ChatStreamState, error: unknown): void {
  state.phase = "error";
  state.error = error;
  if (error instanceof MessageSaveError) {
    state.content = assistantContentOf(error.messages) ?? state.content;
  }
}

interface StartSendStreamOptions {
  chatId: string;
  history: HistoryMessage[];
  request: TurnRequest;
  userMessage: Message;
  discard?: string[];
  ready?: Promise<void>;
}

export function startSendStream(options: StartSendStreamOptions): boolean {
  const { chatId, history, request, userMessage, discard = [], ready } = options;
  if (!canStartStream(chatId)) return false;

  const state: ChatStreamState = {
    phase: "streaming",
    kind: "send",
    userMessage,
    request,
    content: "",
    activity: null,
    thinkingSince: null,
    saved: null,
    retryResponse: null,
    discarded: discard,
    error: null,
  };
  streams.set(chatId, state);

  const isFirstMessage = history.length === 0;
  const imageNames = request.images.map((image) => image.name);
  const wantAiTitle = isFirstMessage && getChatTitleMode() === "ai";
  let titleCaptured = false;
  const signal = startController(chatId);

  void (async () => {
    try {
      await ready;
      throwIfStopped(signal);
      if (isFirstMessage && !wantAiTitle) {
        void fallbackTitleChat(chatId, request.content, imageNames);
      }

      const saved = await sendMessage(
        chatId,
        history,
        request,
        {
          onToken: (token) => {
            state.activity = null;
            state.content += token;
            state.thinkingSince = thinkingSince(state.content, state.thinkingSince);
            notifySoon(chatId);
          },
          onActivity: (activity) => {
            state.activity = activity;
            notify(chatId);
          },
          onTitle: wantAiTitle
            ? (title) => {
              titleCaptured = true;
              void applyChatTitle(chatId, title);
            }
            : undefined,
          signal,
        },
        discard,
      );
      if (wantAiTitle && !titleCaptured) {
        void fallbackTitleChat(chatId, request.content, imageNames);
      }

      state.phase = "done";
      state.saved = saved;
      chatsChanged.emit();
      if (!signal.aborted) {
        const answer = assistantContentOf(saved) ?? "";
        void maybeAutoMemory(chatId, answer, setChatBrief);
      }
    } catch (error) {
      recordStreamError(state, error);
    }
    controllers.delete(chatId);
    notify(chatId);
  })();
  return true;
}

export function startRetryStream(target: RetryTarget): boolean {
  const { chatId } = target;
  if (!canStartStream(chatId)) return false;

  const state: ChatStreamState = {
    phase: "streaming",
    kind: "retry",
    userMessage: null,
    request: { content: "", model: target.model, webSearch: false, images: [], files: [] },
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
      const response = await retryMessage(target, {
        onToken: (token) => {
          state.content += token;
          state.thinkingSince = thinkingSince(state.content, state.thinkingSince);
          notifySoon(chatId);
        },
        signal,
      });

      state.phase = "done";
      state.retryResponse = response;
    } catch (error) {
      recordStreamError(state, error);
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

  void error.retry()
    .then((saved) => {
      if (state.kind === "send") {
        state.saved = saved;
      } else {
        state.retryResponse = assistantContentOf(saved) ?? state.content;
      }
      state.error = null;
      state.phase = "done";
      chatsChanged.emit();
    })
    .catch(() => {
      state.phase = "error";
    })
    .finally(() => {
      controllers.delete(chatId);
      notify(chatId);
    });
  return true;
}
