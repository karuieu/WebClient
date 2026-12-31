"use client";

import * as React from "react";
import type { PhotoSource } from "@/components/app/chat/Photo";
import { type SharedChatState, SharedChatView } from "@/components/app/share/SharedChatView";
import { useToast } from "@/components/Toast";
import { sharedMessages } from "@/components/wired/sharedChatView";
import type { StoredPhoto } from "@/lib/messages/vision";
import { type OpenedShare, openShare, type ReportReason, reportShare, ShareUnavailableError } from "@/lib/share/openShare";

function subscribeToAddress(listener: () => void): () => void {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

function photoSources({ openPhoto }: OpenedShare): (photo: StoredPhoto) => PhotoSource {
  const opened = new Map<string, string>();
  return (photo) => ({
    id: photo.id,
    name: photo.name,
    opened: () => opened.get(photo.id),
    open: async () => {
      const data = opened.get(photo.id) ?? await openPhoto(photo);
      opened.set(photo.id, data);
      return data;
    },
  });
}

export function SharedChatReader({ shareId }: { shareId: string }): React.JSX.Element {
  const { showSuccess, showError } = useToast();
  const linkKey = React.useSyncExternalStore(subscribeToAddress, () => window.location.hash.slice(1), () => null);
  const [attempt, setAttempt] = React.useState(0);
  const [chat, setChat] = React.useState<SharedChatState>({ state: "loading" });
  const [reporting, setReporting] = React.useState(false);
  const [sending, setSending] = React.useState(false);

  React.useEffect(() => {
    if (linkKey === null) return;
    let current = true;
    setChat({ state: "loading" });
    openShare(shareId, linkKey).then(
      (share) => {
        if (!current) return;
        setChat({
          state: "open",
          title: share.chat.title,
          messages: sharedMessages(share.chat, photoSources(share)),
        });
      },
      (error: unknown) => {
        if (!current) return;
        setChat(error instanceof ShareUnavailableError
          ? { state: "unavailable" }
          : { state: "failed", onRetry: () => setAttempt((n) => n + 1) });
      },
    );
    return () => {
      current = false;
    };
  }, [shareId, linkKey, attempt]);

  const report = async (reason: ReportReason) => {
    setSending(true);
    try {
      await reportShare(shareId, reason);
      setReporting(false);
      showSuccess("Reported. Thank you.");
    } catch {
      showError("The report wasn't sent. Please try again.");
    } finally {
      setSending(false);
    }
  };

  return (
    <SharedChatView
      chat={chat}
      report={{ open: reporting, sending, onOpenChange: setReporting, onReport: (reason) => void report(reason) }}
    />
  );
}
