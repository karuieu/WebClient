"use client";

import * as React from "react";
import { INCOGNITO_CHAT_ID, type Message, sendIncognitoMessage, type TurnRequest } from "@/lib/chat/chat";
import { StoppedError } from "@/lib/core/errors";
import { clearQuoted, markQuoted } from "@/lib/messages/quotedHighlight";
import {
  selectVersion,
  showNewest,
  visibleMessages,
  withNewVersion,
  withoutTurn,
} from "@/lib/messages/conversation";
import { packMessageContent } from "@/lib/messages/vision";
import { downloadArtifact } from "@/lib/artifacts/artifacts";
import { toBlockquote } from "@/lib/messages/quote";
import { thinkingSince } from "@/lib/messages/streamTags";
import { useToast } from "@/components/Toast";
import { ChatView } from "@/components/app/chat/ChatView";
import { DropOverlay } from "@/components/app/DropOverlay";
import type { Costume } from "@/components/kit/icons";
import { useComposer } from "@/components/wired/useComposer";
import {
  artifactPanelOf,
  type CardImages,
  errorText,
  pendingQuestions,
  type Streaming,
  toViewData,
  useEnclave,
  useFollowNewVersions,
} from "@/components/wired/messageView";
import { useCardImageLoader } from "@/components/wired/useCardImages";
import { useMessageEdit } from "@/components/wired/useMessageEdit";

const INCOGNITO_VERSIONS_BACK = 3;

type IncognitoChatProps = {
  first: TurnRequest;
  halloween?: Costume;
};

export function IncognitoChat({ first, halloween }: IncognitoChatProps): React.JSX.Element {
  const { showError } = useToast();
  const [messages, setMessages] = React.useState<Message[]>([]);
  const [selection, setSelection] = React.useState<Record<string, number>>({});
  const [stream, setStream] = React.useState<Streaming>(null);
  const [quote, setQuote] = React.useState<string | null>(null);
  const [openArtifact, setOpenArtifact] = React.useState<string | null>(null);
  const shown = React.useMemo(
    () => visibleMessages(withoutTurn(messages, stream?.replaced ?? []), selection),
    [messages, stream?.replaced, selection],
  );
  const shownRef = React.useRef(shown);
  shownRef.current = shown;
  const started = React.useRef(false);

  const composer = useComposer({ onSubmit: () => submit(), fixedModel: true });
  const { restore: restoreComposer, setWebSearch: setComposerWebSearch, setModel: setComposerModel } =
    composer;
  const messageEdit = useMessageEdit(composer, quote, setQuote);
  const { editing } = messageEdit;
  const resumeEdit = React.useRef(messageEdit.resume);
  resumeEdit.current = messageEdit.resume;
  const streaming = stream !== null;
  const model = composer.model;

  React.useEffect(() => clearQuoted, []);

  const send = React.useCallback((request: TurnRequest, replaced: Message[] = []) => {
    setQuote(null);
    clearQuoted();

    const kept = withoutTurn(shownRef.current, replaced);
    const history = kept.map(({ role, content, model }) => ({ role, content, model }));
    const pending: Message = {
      id: `pending-${Date.now()}`,
      chat_id: INCOGNITO_CHAT_ID,
      role: "user",
      content: packMessageContent(request.content, request.images, request.files),
      model: request.model,
      tokens: 0,
      pinned: false,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, pending]);
    setStream({ content: "", activity: null, replaced });

    sendIncognitoMessage(history, request, {
      onToken: (token) =>
        setStream((s) => {
          if (!s) return s;
          const content = s.content + token;
          return {
            ...s,
            activity: null,
            content,
            thinkingSince: thinkingSince(content, s.thinkingSince ?? null),
          };
        }),
      onActivity: (activity) => {
        setStream((current) => {
          if (!current) return current;
          return { ...current, activity };
        });
      },
    })
      .then((pair) => {
        const saved = pair.map((message) => {
          const old = replaced.find(({ role }) => role === message.role);
          return old ? { ...message, variant_group: old.variant_group ?? crypto.randomUUID() } : message;
        });
        // As in a saved chat, the versions not chosen go once the conversation moves on.
        setMessages((prev) =>
          withNewVersion(
            replaced.length ? prev.filter((m) => m.id !== pending.id) : kept,
            replaced,
            saved,
          )
        );
        setSelection((prev) => showNewest(prev, saved));
      })
      .catch((error: unknown) => {
        setMessages((prev) => prev.filter((m) => m.id !== pending.id));
        if (replaced.length) resumeEdit.current(replaced[0], request);
        else restoreComposer(request.content, undefined, undefined, request.images, request.files);
        if (!(error instanceof StoppedError)) showError(errorText(error, "Failed to send message"));
      })
      .finally(() => setStream(null));
  }, [restoreComposer, showError]);

  // A ref, not state: Strict Mode runs this effect twice and the first message must go once.
  React.useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (first.webSearch) setComposerWebSearch(true);
    setComposerModel(first.model);
    send(first);
  }, [first, send, setComposerModel, setComposerWebSearch]);

  const submit = () => {
    if (composer.isEmpty || streaming) return;
    const typed = composer.text.trim();
    const content = quote ? `${toBlockquote(quote)}\n\n${typed}`.trim() : typed;

    const { images, files, webSearch } = composer;
    const request = { content, model, images, files, webSearch };
    if (editing) {
      send(request, shown.slice(shown.findLastIndex((m) => m.role === "user")));
      messageEdit.finish();
    } else {
      send(request);
      composer.reset();
    }
  };

  const [cardImages, setCardImages] = React.useState<CardImages>(new Map());
  const { data, artifacts, imageAddresses } = React.useMemo(
    () => toViewData(shown, stream, undefined, undefined, cardImages),
    [shown, stream, cardImages],
  );
  useCardImageLoader(imageAddresses, setCardImages);
  const current = openArtifact ? artifacts.get(openArtifact) : undefined;
  useFollowNewVersions(current, setOpenArtifact);
  const enclave = useEnclave(model, streaming, { open: !!current, close: () => setOpenArtifact(null) });
  const [dismissedQuestions, setDismissedQuestions] = React.useState<string | null>(null);
  const asking = editing ? null : pendingQuestions(data, dismissedQuestions);
  const lastQuestion = shown.findLast((m) => m.role === "user");

  return (
    <div className="relative flex min-h-0 flex-1 flex-col" {...composer.drop.dropHandlers}>
      <DropOverlay active={composer.drop.isDragging} note={composer.props.attachNote} />
      <ChatView
        title="Incognito chat"
        halloween={halloween}
        enclave={enclave}
        messages={data}
        composer={{
          ...composer.props,
          sending: streaming,
          editing: editing
            ? { id: editing.id, inNewChat: false, onCancel: messageEdit.finish }
            : undefined,
          quote,
          onClearQuote: () => {
            setQuote(null);
            clearQuoted();
          },
        }}
        onQuote={(text) => {
          const selection = window.getSelection();
          clearQuoted();
          if (selection?.rangeCount) markQuoted(selection.getRangeAt(0));
          setQuote(text);
        }}
        onEdit={() => {
          clearQuoted();
          if (lastQuestion) void messageEdit.edit(lastQuestion);
        }}
        canEdit={(messageId) => !streaming && messageId === lastQuestion?.id}
        onVariant={(id, dir) => setSelection((prev) => selectVersion(shown, prev, id, dir))}
        questions={asking && {
          ...asking,
          onAnswer: (answer) => {
            setDismissedQuestions(asking.id);
            send({ content: answer, model, images: [], files: [], webSearch: composer.webSearch });
          },
          onSkip: () => setDismissedQuestions(asking.id),
        }}
        onOpenArtifact={(a) => setOpenArtifact(a.id)}
        onDownloadArtifact={(a) => {
          const art = artifacts.get(a.id);
          if (art) downloadArtifact(art);
        }}
        artifactPanel={artifactPanelOf(openArtifact, current, () =>
          setOpenArtifact(null), INCOGNITO_VERSIONS_BACK)}
      />
    </div>
  );
}
