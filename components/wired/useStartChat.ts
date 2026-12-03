"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";
import { useToast } from "@/components/Toast";
import { getUser } from "@/lib/account/session";
import { startChat } from "@/lib/chat/startChat";
import { keepUnsentMessage, type FirstMessage } from "@/lib/ui/handoff";

/** Sends the first message of a new chat and opens the chat's page. Leaving the page early doesn't stop or repeat the message. */
export function useStartChat(): {
  starting: boolean;
  start: (first: FirstMessage, options: { projectId?: string; memoryEnabled: boolean }) => Promise<void>;
} {
  const router = useRouter();
  const { showError } = useToast();
  const [starting, setStarting] = React.useState(false);
  // Enter pressed twice reaches the same render, so the state alone can't stop the second one.
  const startingRef = React.useRef(false);
  const onPage = React.useRef(false);
  React.useEffect(() => {
    onPage.current = true;
    return () => {
      onPage.current = false;
    };
  }, []);

  const start = async (first: FirstMessage, options: { projectId?: string; memoryEnabled: boolean }): Promise<void> => {
    if (startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    const owner = getUser()?.id;
    const id = crypto.randomUUID();
    const href = options.projectId ? `/projects/${options.projectId}/${id}` : `/chat/${id}`;
    // The page and its code come while the chat is being created; by default Next loads nothing of a dynamic page early.
    router.prefetch(href, { kind: PrefetchKind.FULL });
    try {
      await startChat(id, first, options);
      if (options.projectId || !onPage.current) window.dispatchEvent(new CustomEvent("karui-reload-chats"));
      if (onPage.current) router.push(href);
    } catch (error) {
      startingRef.current = false;
      setStarting(false);
      if (!onPage.current) keepUnsentMessage(first, owner);
      showError(error instanceof Error ? error.message : "Couldn't start the chat");
    }
  };
  return { starting, start };
}
