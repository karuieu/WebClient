"use client";

import * as React from "react";
import type { Message, TurnRequest } from "@/lib/chat/chat";
import { openPhoto } from "@/lib/chat/photos";
import { splitQuote } from "@/lib/messages/quote";
import { type ChatImage, parseMessageContent } from "@/lib/messages/vision";
import { useToast } from "@/components/Toast";
import type { useComposer } from "@/components/wired/useComposer";

type Draft = Pick<TurnRequest, "content" | "skill" | "artifacts" | "images" | "files"> & {
  quote: string | null;
};

const EMPTY_DRAFT: Draft = { content: "", images: [], files: [], quote: null };

/** Puts a sent message back into the composer, and keeps what was being written there until the edit ends. */
export function useMessageEdit(
  composer: ReturnType<typeof useComposer>,
  quote: string | null,
  setQuote: (quote: string | null) => void,
): {
  editing: Message | null;
  edit: (message: Message) => Promise<void>;
  resume: (message: Message, request: TurnRequest) => void;
  finish: () => void;
} {
  const { showError } = useToast();
  const [editing, setEditing] = React.useState<Message | null>(null);
  const kept = React.useRef<Draft | null>(null);

  const write = ({ content, skill, artifacts, images, files, quote }: Draft) => {
    setQuote(quote);
    composer.restore(content, skill, artifacts, images, files);
  };

  const resume = (message: Message, request: Omit<Draft, "quote">) => {
    const { message: content, skill, artifacts, images, files } = composer;
    if (!editing) kept.current = { content, skill, artifacts, images, files, quote };
    const sent = splitQuote(request.content);
    setEditing(message);
    write({ ...request, content: sent.text, quote: sent.quote });
  };

  const edit = async (message: Message) => {
    const { text, images, files, skill, artifacts } = parseMessageContent(message.content);
    let opened: ChatImage[];
    try {
      opened = await Promise.all(images.map(async (image) =>
        "data" in image
          ? image
          : { name: image.name, mime: image.mime, data: await openPhoto(message.chat_id, message.id, image) }
      ));
    } catch (error) {
      showError(error instanceof Error ? error.message : "Couldn't load the photos of this message.");
      return;
    }
    resume(message, { content: text, images: opened, files, skill, artifacts });
  };

  const finish = () => {
    setEditing(null);
    write(kept.current ?? EMPTY_DRAFT);
    kept.current = null;
  };

  return { editing, edit, resume, finish };
}
