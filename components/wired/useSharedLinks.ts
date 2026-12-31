import * as React from "react";
import type { SharedLink, SharedLinkActions } from "@/components/app/share/SharedLinks";
import { useToast } from "@/components/Toast";
import { getChat, getMessages } from "@/lib/chat/chat";
import { statusOf } from "@/lib/core/errors";
import { visibleMessages } from "@/lib/messages/conversation";
import { type ChatContent, listShares, type Share, turnOffShare, updateShare } from "@/lib/share/shares";

const REFUSED = new Map([
  [403, "Sharing comes with Pro."],
  [409, "You have 100 shared links. Turn one off in Settings to share another chat."],
  [413, "This chat is too large to share. Try it without photos and files."],
  [507, "Your storage is full. Delete something to make room for this link."],
]);

export function shareErrorText(error: unknown, fallback: string): string {
  const refused = REFUSED.get(statusOf(error) ?? 0);
  if (refused) return refused;
  return error instanceof Error && error.message ? error.message : fallback;
}

export function toLink({ id, disabled, expiresAt, link }: Share, title: string): SharedLink {
  return { id, title, disabled, expiresAt, link };
}

async function savedContent(chatId: string): Promise<ChatContent> {
  const [{ title }, messages] = await Promise.all([getChat(chatId), getMessages(chatId)]);
  return { title, messages: visibleMessages(messages, {}) };
}

/** The links of the chat on screen, updated with what it shows, or of every chat. */
export function useSharedLinks(wanted: boolean, onScreen?: { chatId: string; content: ChatContent }): {
  shares: Share[] | null;
  failed: boolean;
  reload: () => Promise<void>;
  actions: SharedLinkActions;
} {
  const { showSuccess, showError } = useToast();
  const chatId = onScreen?.chatId;
  const [shares, setShares] = React.useState<Share[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [busy, setBusy] = React.useState<SharedLinkActions["busy"]>(null);

  const reload = React.useCallback(
    () =>
      listShares(chatId).then(
        (list) => {
          setShares(list);
          setFailed(false);
        },
        () => setFailed(true),
      ),
    [chatId],
  );
  React.useEffect(() => {
    if (wanted) void reload();
  }, [wanted, reload]);

  const run = async (
    id: string,
    action: "update" | "turn-off",
    work: (share: Share) => Promise<void>,
    [done, failure]: [string, string],
  ) => {
    const share = shares?.find((one) => one.id === id);
    if (!share) return;
    setBusy({ id, action });
    try {
      await work(share);
      await reload();
      showSuccess(done);
    } catch (error) {
      showError(shareErrorText(error, failure));
    } finally {
      setBusy(null);
    }
  };

  return {
    shares,
    failed,
    reload,
    actions: {
      busy,
      onCopy: (link) => {
        navigator.clipboard.writeText(link).then(
          () => showSuccess("Link copied"),
          () => showError("Couldn't copy the link"),
        );
      },
      onUpdate: (id) =>
        void run(id, "update", async (share) => updateShare(share, onScreen?.content ?? await savedContent(share.chatId)), [
          "Link updated",
          "Couldn't update the link",
        ]),
      onTurnOff: (id) =>
        void run(id, "turn-off", ({ id }) => turnOffShare(id), ["Link turned off", "Couldn't turn off the link"]),
    },
  };
}
