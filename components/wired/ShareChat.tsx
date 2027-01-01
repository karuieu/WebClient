"use client";

import * as React from "react";
import type { PhotoSource } from "@/components/app/chat/Photo";
import { type ShareChoices, ShareDialog } from "@/components/app/share/ShareDialog";
import { useSession } from "@/components/SessionProvider";
import { useToast } from "@/components/Toast";
import { sharedMessages } from "@/components/wired/sharedChatView";
import { shareErrorText, toLink, useSharedLinks } from "@/components/wired/useSharedLinks";
import { isPaidTier } from "@/lib/account/plan";
import type { Message } from "@/lib/chat/chat";
import { openedPhoto, openPhoto } from "@/lib/chat/photos";
import { visibleMessages } from "@/lib/messages/conversation";
import type { StoredPhoto } from "@/lib/messages/vision";
import { type PhotoToShare, sharedCopy } from "@/lib/share/sharedCopy";
import { createShare } from "@/lib/share/shares";

const DAY_MS = 86_400_000;
const START: ShareChoices = { expiry: "30", date: "", attachments: true };

function inputDate(date: Date): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

function expiryOf({ expiry, date }: ShareChoices): Date | null {
  if (expiry === "never") return null;
  if (expiry === "date") return new Date(`${date}T23:59:59`);
  return new Date(Date.now() + Number(expiry) * DAY_MS);
}

function previewPhoto(chatId: string, photos: PhotoToShare[]): (photo: StoredPhoto) => PhotoSource {
  const originals = new Map(photos.map((photo) => [photo.id, photo]));
  return ({ id, name }) => {
    const original = originals.get(id);
    if (!original) throw new Error("A shared photo comes from a message.");
    const { image, messageId } = original;
    if ("data" in image) return { name, src: image.data };
    return { id, name, opened: () => openedPhoto(image.id), open: () => openPhoto(chatId, messageId, image) };
  };
}

interface ShareChatProps {
  open: boolean;
  onClose: () => void;
  chatId: string;
  title: string;
  messages: Message[];
  selection: Record<string, number>;
}

export function ShareChat({ open, onClose, chatId, title, messages, selection }: ShareChatProps): React.JSX.Element {
  const { user } = useSession();
  const { showError } = useToast();
  const paid = isPaidTier(user?.tier);
  const [choices, setChoices] = React.useState(START);
  const [creating, setCreating] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const { attachments } = choices;

  React.useEffect(() => {
    if (!open) return;
    setChoices(START);
    setCreating(false);
  }, [open]);

  const content = React.useMemo(
    () => ({ title, messages: open ? visibleMessages(messages, selection) : [] }),
    [open, title, messages, selection],
  );
  const { shares, failed, reload, actions } = useSharedLinks(open && paid, { chatId, content });
  const { preview, hasAttachments } = React.useMemo(() => {
    let next = 0;
    const copy = (withAttachments: boolean) =>
      sharedCopy(content.title, content.messages, withAttachments, () => String(next++));
    const whole = copy(true);
    const shown = attachments ? whole : copy(false);
    return {
      preview: sharedMessages(shown.chat, previewPhoto(chatId, shown.photos)),
      hasAttachments: whole.chat.messages.some((m) => m.role === "user" && m.photos.length + m.files.length > 0),
    };
  }, [content, attachments, chatId]);

  React.useEffect(() => {
    if (!open || !failed) return;
    showError("Couldn't load your shared links. Please try again.");
    onClose();
  }, [open, failed, showError, onClose]);

  const create = async () => {
    setSaving(true);
    try {
      await createShare(chatId, content, { attachments, expiresAt: expiryOf(choices) });
      await reload();
      setCreating(false);
    } catch (error) {
      showError(shareErrorText(error, "Couldn't create the link"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <ShareDialog
      open={open}
      onClose={onClose}
      paid={paid}
      links={shares && shares.map((share) => toLink(share, title))}
      linkActions={actions}
      creating={creating}
      onCreating={setCreating}
      title={title}
      preview={preview}
      hasAttachments={hasAttachments}
      choices={choices}
      firstDate={inputDate(new Date())}
      onChoices={(patch) => setChoices((all) => ({ ...all, ...patch }))}
      saving={saving}
      onCreate={() => void create()}
    />
  );
}
