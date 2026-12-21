"use client";

import * as React from "react";
import { EnclavePanel } from "@/components/app/chat/EnclavePanel";
import { DropOverlay } from "@/components/app/DropOverlay";
import { ProjectHome } from "@/components/app/project/ProjectWorkspace";
import { ChatScreen } from "@/components/wired/ChatScreen";
import { useEnclave } from "@/components/wired/messageView";
import { ProjectFrameContext } from "@/components/wired/ProjectScreen";
import { useComposer } from "@/components/wired/useComposer";
import { useStartChat } from "@/components/wired/useStartChat";

export function ProjectNewChat({ projectId }: { projectId: string }): React.JSX.Element | null {
  const frame = React.useContext(ProjectFrameContext);
  const composer = useComposer({ onSubmit: () => send(), artifactsEnabled: true });
  const { starting, start } = useStartChat();
  const enclave = useEnclave(composer.model, false);
  const enclaveOpen = !!enclave?.panel.open;
  const setSidePanelOpen = frame?.setSidePanelOpen;
  React.useEffect(() => {
    setSidePanelOpen?.(enclaveOpen);
    return () => setSidePanelOpen?.(false);
  }, [setSidePanelOpen, enclaveOpen]);

  const send = () => {
    if (composer.isEmpty || starting) return;
    const first = {
      content: composer.message,
      model: composer.model,
      webSearch: composer.webSearch,
      images: composer.images,
      files: composer.files,
      artifacts: composer.artifacts,
    };
    void start(first, { projectId, memoryEnabled: true });
  };

  if (!frame) return null;
  const name = frame.project?.name ?? "";

  return (
    <div className="relative flex min-h-0 flex-1 flex-col" {...composer.drop.dropHandlers}>
      <DropOverlay active={composer.drop.isDragging} note={composer.props.attachNote} />
      <div className="flex min-h-0 flex-1">
        <ProjectHome
          name={name}
          goal={frame.project?.goal ?? ""}
          header={{
            ...frame.header,
            onTogglePanel: enclaveOpen
              ? () => enclave?.panel.onOpenChange(false)
              : frame.header.onTogglePanel,
          }}
          enclave={enclave}
          libraryNote={frame.libraryNote}
          onAddGoal={frame.openSettings}
          composer={{
            ...composer.props,
            sending: starting,
            placeholder: name
              ? `Start a chat in ${name}…`
              : undefined,
          }}
        />
        {enclave && <EnclavePanel {...enclave.panel} />}
      </div>
    </div>
  );
}

export function ProjectChat({ projectId, chatId }: { projectId: string; chatId: string }): React.JSX.Element {
  const frame = React.useContext(ProjectFrameContext);
  return (
    <ChatScreen
      key={chatId}
      chatId={chatId}
      project={frame
        ? {
          routeProjectId: projectId,
          header: frame.header,
          library: frame.library,
          onSidePanelOpen: frame.setSidePanelOpen,
        }
        : undefined}
    />
  );
}
