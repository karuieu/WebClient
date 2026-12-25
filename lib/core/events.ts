import type { Chat } from "@/lib/chat/chat";

export interface Channel<T> {
  emit: (detail: T) => void;
  listen: (listener: (detail: T) => void) => () => void;
}

function channel<T = void>(): Channel<T> {
  const listeners = new Set<(detail: T) => void>();
  return {
    emit: (detail) => [...listeners].forEach((listener) => listener(detail)),
    listen: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const chatCreated = channel<Chat>();
export const chatRenamed = channel<{ id: string; title: string }>();
export const chatsChanged = channel();
export const projectsChanged = channel<{ id: string; deleted?: boolean } | void>();
export const projectFilesChanged = channel<{ projectId: string }>();
export const projectMemoryChanged = channel<{ projectId: string }>();
export const memoryChanged = channel();
export const skillsChanged = channel();
export const connectorsChanged = channel();
export const draftOffered = channel();
export const unsentMessage = channel();
