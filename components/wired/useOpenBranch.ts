"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import { errorText } from "@/components/wired/messageView";
import type { Chat } from "@/lib/chat/chat";

/** Opens the new chat once it has its messages, unless the user has left the page by then. */
export function useOpenBranch(): {
  branching: string | null;
  openBranch: (messageId: string, make: () => Promise<Chat>) => Promise<void>;
} {
  const router = useRouter();
  const { showError } = useToast();
  const [branching, setBranching] = React.useState<string | null>(null);
  // A double click reaches the same render, so the state alone can't stop the second branch.
  const running = React.useRef(false);
  const onPage = React.useRef(false);
  React.useEffect(() => {
    onPage.current = true;
    return () => {
      onPage.current = false;
    };
  }, []);

  const openBranch = async (messageId: string, make: () => Promise<Chat>): Promise<void> => {
    if (running.current) return;
    running.current = true;
    setBranching(messageId);
    try {
      const { id, project_id } = await make();
      if (onPage.current) router.push(project_id ? `/projects/${project_id}/${id}` : `/chat/${id}`);
    } catch (error) {
      showError(errorText(error, "Couldn't branch this chat"));
    }
    running.current = false;
    setBranching(null);
  };
  return { branching, openBranch };
}
