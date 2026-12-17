"use client";

import { Suspense, useContext, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "@/components/SessionProvider";
import { truncateName, GREETING_NAME_MAX_CHARS } from "@/lib/account/auth";
import { registerDraftRescue, takeDraft } from "@/lib/ui/draftRescue";
import { takeUnsentMessage } from "@/lib/ui/handoff";
import { draftOffered, unsentMessage } from "@/lib/core/events";
import type { TurnRequest } from "@/lib/chat/chat";
import { NewChatView } from "@/components/app/NewChatView";
import { isHalloweenSeason, pickCostume } from "@/components/app/greeting";
import { useNow } from "@/components/kit/useMounted";
import { ProjectPickerDialog } from "@/components/app/Dialogs";
import { DropOverlay } from "@/components/app/DropOverlay";
import { EnclavePanel } from "@/components/app/chat/EnclavePanel";
import { IncognitoChat } from "@/components/wired/IncognitoChat";
import { useEnclave } from "@/components/wired/messageView";
import { useComposer } from "@/components/wired/useComposer";
import { LibraryContext } from "@/components/wired/useLibrary";
import { useStartChat } from "@/components/wired/useStartChat";
import { WelcomeHost } from "@/components/wired/WelcomeHost";

export default function NewChatPage(): React.JSX.Element {
  return (
    <Suspense fallback={null}>
      <NewChat />
    </Suspense>
  );
}

function NewChat() {
  const router = useRouter();
  const incognito = useSearchParams().has("incognito");
  const [incognitoFirst, setIncognitoFirst] = useState<TurnRequest | null>(null);
  const { user } = useSession();
  const { chats, raw, loading } = useContext(LibraryContext);
  const [memoryOn, setMemoryOn] = useState(true);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const project = raw.projects.find((p) => p.id === projectId);
  const textRef = useRef("");
  const now = useNow();
  // Drawn once per visit: toggling incognito only changes the query, so the costume stays and the chat header gets the same one.
  const [costume] = useState(pickCostume);
  const halloween = now && isHalloweenSeason(now) ? costume : undefined;

  const composer = useComposer({ onSubmit: () => handleSend(), skillsEnabled: !incognito, projectId });
  const { starting, start } = useStartChat();
  textRef.current = composer.message;

  useEffect(() => {
    if (!incognito) setIncognitoFirst(null);
  }, [incognito]);

  useEffect(() => registerDraftRescue(() => textRef.current), []);
  const setComposerText = composer.setText;
  useEffect(() => {
    const take = () => {
      const draft = takeDraft();
      if (draft) setComposerText(draft);
    };
    take();
    return draftOffered.listen(take);
  }, [setComposerText]);

  const { restore, setModel } = composer;
  useEffect(() => {
    const take = () => {
      if (textRef.current) return;
      const unsent = takeUnsentMessage();
      if (!unsent) return;
      restore(unsent.content, unsent.skill, unsent.artifacts, unsent.images, unsent.files);
      setModel(unsent.model);
    };
    take();
    return unsentMessage.listen(take);
  }, [restore, setModel]);

  const firstMessage = (): TurnRequest => ({
    content: composer.message,
    model: composer.model,
    webSearch: composer.webSearch,
    images: composer.images,
    files: composer.files,
    ...(!incognito && composer.skill ? { skill: composer.skill } : {}),
    ...(composer.artifacts ? { artifacts: composer.artifacts } : {}),
  });

  const handleSend = () => {
    if (composer.isEmpty || starting) return;
    if (incognito) {
      setIncognitoFirst(firstMessage());
      composer.reset();
      return;
    }
    void start(firstMessage(), { projectId: project?.id, memoryEnabled: memoryOn });
  };

  const name = truncateName(user?.display_name || "", GREETING_NAME_MAX_CHARS) || null;
  const enclave = useEnclave(composer.model, false);

  if (incognito && incognitoFirst) return <IncognitoChat first={incognitoFirst} halloween={halloween} />;

  return (
    <div className="relative flex min-h-full flex-1 flex-col" {...composer.drop.dropHandlers}>
      <DropOverlay active={composer.drop.isDragging} note={composer.props.attachNote} />
      <div className="flex min-h-0 flex-1">
        <NewChatView
          key={loading ? "loading" : "ready"}
          name={name}
          returning={chats.length > 0}
          incognito={{ on: incognito, onToggle: () => router.replace(incognito ? "/new" : "/new?incognito") }}
          halloween={halloween}
          enclave={enclave}
          composer={{
            ...composer.props,
            sending: starting,
            memory:
              composer.memoryAvailable && !project && !incognito
                ? { on: memoryOn, onToggle: () => setMemoryOn((m) => !m) }
                : undefined,
            project: incognito
              ? undefined
              : { name: project?.name ?? null, onPick: () => setPicking(true), onClear: () => setProjectId(null) },
          }}
        />
        {enclave && <EnclavePanel {...enclave.panel} />}
      </div>
      <ProjectPickerDialog
        open={picking}
        onClose={() => setPicking(false)}
        onMove={(id) => {
          setProjectId(id);
          setPicking(false);
        }}
        onCreateProject={() => router.push("/projects")}
        currentProjectId={project?.id ?? null}
        projects={raw.projects.map((p) => ({ id: p.id, name: p.name }))}
      />
      <WelcomeHost onMemoryChange={composer.syncMemoryAvailable} />
    </div>
  );
}
