"use client";

import * as React from "react";
import { INCOGNITO_CHAT_ID, type Message, sendIncognitoMessage, type TurnRequest } from "@/lib/chat/chat";
import { StoppedError } from "@/lib/core/errors";
import { forgetPhotos } from "@/lib/chat/photos";
import { clearQuoted, markQuoted } from "@/lib/messages/quotedHighlight";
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

const INCOGNITO_VERSIONS_BACK = 3;

type IncognitoChatProps = {
  first: TurnRequest;
  halloween?: Costume;
};

export function IncognitoChat({ first, halloween }: IncognitoChatProps): React.JSX.Element {
  const { showError } = useToast();
  const [messages, setMessages] = React.useState<Message[]>([]);
  const [stream, setStream] = React.useState<Streaming>(null);
  const [quote, setQuote] = React.useState<string | null>(null);
  const [openArtifact, setOpenArtifact] = React.useState<string | null>(null);
  const messagesRef = React.useRef(messages);
  messagesRef.current = messages;
  const started = React.useRef(false);

  const composer = useComposer({ onSubmit: () => submit(), fixedModel: true });
  const { restore: restoreComposer, setWebSearch: setComposerWebSearch, setModel: setComposerModel } =
    composer;
  const streaming = stream !== null;
  const model = composer.model;

  React.useEffect(() => clearQuoted, []);
  const stop = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => forgetPhotos(INCOGNITO_CHAT_ID), []);

  const send = React.useCallback((request: TurnRequest) => {
    setQuote(null);
    clearQuoted();

    const history = messagesRef.current.map(({ role, content, model }) => ({ role, content, model }));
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
    setStream({ content: "", activity: null });

    const controller = new AbortController();
    stop.current = controller;
    sendIncognitoMessage(history, request, {
      signal: controller.signal,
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
      .then((pair) => setMessages((prev) => [...prev.filter((m) => m.id !== pending.id), ...pair]))
      .catch((error: unknown) => {
        setMessages((prev) => prev.filter((m) => m.id !== pending.id));
        restoreComposer(request.content, undefined, undefined, request.images, request.files);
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

    send({ content, model, images: composer.images, files: composer.files, webSearch: composer.webSearch });
    composer.reset();
  };

  const [cardImages, setCardImages] = React.useState<CardImages>(new Map());
  const { data, artifacts, imageAddresses } = React.useMemo(
    () => toViewData(messages, stream, undefined, undefined, cardImages),
    [messages, stream, cardImages],
  );
  useCardImageLoader(imageAddresses, setCardImages);
  const current = openArtifact ? artifacts.get(openArtifact) : undefined;
  useFollowNewVersions(current, setOpenArtifact);
  const enclave = useEnclave(model, streaming, { open: !!current, close: () => setOpenArtifact(null) });
  const [dismissedQuestions, setDismissedQuestions] = React.useState<string | null>(null);
  const asking = pendingQuestions(data, dismissedQuestions);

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
          onStop: () => stop.current?.abort(),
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
