"use client";

import * as React from "react";
import { InsideAppContext } from "@/components/app/chat/AppLink";
import { type ArtifactData, AssistantMessage, type MessageData, UserMessage } from "@/components/app/chat/Messages";
import { Spinner } from "@/components/kit/Spinner";
import type { SharedArtifact } from "@/lib/share/sharedChat";

const SharedArtifactViewer = React.lazy(() => import("@/components/app/share/SharedArtifactViewer"));

export type SharedMessagesData = { data: MessageData[]; artifacts: ReadonlyMap<string, SharedArtifact> };

export function SharedMessages({ data, artifacts }: SharedMessagesData): React.JSX.Element {
  const [open, setOpen] = React.useState<SharedArtifact | null>(null);
  const last = data.findLast((message) => message.role === "assistant")?.id;
  const openArtifact = ({ id }: ArtifactData) => setOpen(artifacts.get(id) ?? null);

  return (
    <InsideAppContext.Provider value={false}>
      <div className="flex flex-col gap-10">
        {data.map((message) =>
          message.role === "user" ? (
            <UserMessage key={message.id} message={message} enter={false} />
          ) : (
            <AssistantMessage
              key={message.id}
              message={message}
              isLast={message.id === last}
              enter={false}
              onOpenArtifact={openArtifact}
            />
          )
        )}
      </div>
      {open && (
        <React.Suspense
          fallback={<div className="fixed inset-0 z-[90] grid place-items-center bg-black/40"><Spinner /></div>}
        >
          <SharedArtifactViewer artifact={open} onClose={() => setOpen(null)} />
        </React.Suspense>
      )}
    </InsideAppContext.Provider>
  );
}
