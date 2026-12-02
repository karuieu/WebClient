"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { createChat, deleteChat, ensureChatModelAvailable, type ModelType } from "@/lib/chat/chat";
import { stashFirstMessage } from "@/lib/ui/handoff";
import { assignChatToProject } from "@/lib/projects/projects";
import { useToast } from "@/components/Toast";
import { EnclavePanel } from "@/components/app/chat/EnclavePanel";
import { DropOverlay } from "@/components/app/DropOverlay";
import { ProjectHome } from "@/components/app/project/ProjectWorkspace";
import { ChatScreen } from "@/components/wired/ChatScreen";
import { useEnclave } from "@/components/wired/messageView";
import { ProjectFrameContext } from "@/components/wired/ProjectScreen";
import { useComposer } from "@/components/wired/useComposer";


export function ProjectNewChat({ projectId }: { projectId: string }): React.JSX.Element | null {
  const router = useRouter();
  const { showError } = useToast();
  const frame = React.useContext(ProjectFrameContext);
  const [starting, setStarting] = React.useState(false);
  const composer = useComposer({ onSubmit: () => void start(), artifactsEnabled: true });
  const enclave = useEnclave(composer.model, false);
  const enclaveOpen = !!enclave?.panel.open;
  const setSidePanelOpen = frame?.setSidePanelOpen;
  React.useEffect(() => {
    setSidePanelOpen?.(enclaveOpen);
    return () => setSidePanelOpen?.(false);
  }, [setSidePanelOpen, enclaveOpen]);

  async function start() {
    if (composer.isEmpty || starting) return;
    setStarting(true);
    try {
      await ensureChatModelAvailable(composer.model as ModelType);
      const chat = await createChat();
      // A chat left outside the project would get the user's memory instead of
      // the project's, so it goes rather than stays.
      await assignChatToProject(projectId, chat.id).catch(async () => {
        await deleteChat(chat.id).catch(() => {});
        throw new Error("Couldn't start a chat in this project");
      });
      stashFirstMessage(chat.id, {
        content: composer.text.trim(),
        model: composer.model as ModelType,
        webSearch: composer.webSearch,
        images: composer.images,
        files: composer.files,
        artifacts: composer.artifacts,
      });
      window.dispatchEvent(new CustomEvent("karui-reload-chats"));
      router.push(`/projects/${projectId}/${chat.id}`);
    } catch (error) {
      showError(error instanceof Error ? error.message : "Couldn't start the chat");
      setStarting(false);
    }
  }

  if (!frame) return null;
  const name = frame.project?.name ?? "";

  return (
    <div className="relative flex min-h-0 flex-1 flex-col" {...composer.drop.dropHandlers}>
      <DropOverlay active={composer.drop.isDragging} note={composer.props.attachNote} />
      <div className="flex min-h-0 flex-1">
        <ProjectHome
          name={name}
          goal={frame.project?.goal ?? ""}
          header={{ ...frame.header, onTogglePanel: enclaveOpen ? () => enclave?.panel.onOpenChange(false) : frame.header.onTogglePanel }}
          enclave={enclave}
          libraryNote={frame.libraryNote}
          onAddGoal={frame.openSettings}
          composer={{ ...composer.props, sending: starting, placeholder: name ? `Start a chat in ${name}…` : undefined }}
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
      project={frame ? { routeProjectId: projectId, header: frame.header, library: frame.library, onSidePanelOpen: frame.setSidePanelOpen } : undefined}
    />
  );
}
