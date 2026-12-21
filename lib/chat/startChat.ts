import { createChat, deleteChat, ensureChatModelAvailable } from "@/lib/chat/chat";
import { startSendStream, unsavedUserMessage } from "@/lib/chat/chatStream";
import { rememberChat } from "@/lib/chat/openedChats";
import { chatCreated } from "@/lib/core/events";
import { assignChatToProject } from "@/lib/projects/projects";
import type { TurnRequest } from "@/lib/chat/chat";

export async function startChat(
  id: string,
  first: TurnRequest,
  { projectId, memoryEnabled }: { projectId?: string; memoryEnabled: boolean },
): Promise<void> {
  await ensureChatModelAvailable(first.model);
  const chat = { ...(await createChat(id, memoryEnabled)), project_id: projectId };
  if (projectId) {
    // A chat left outside the project would get the user's memory instead of the project's, so it goes rather
    // than stays.
    await assignChatToProject(projectId, id).catch(async () => {
      await deleteChat(id).catch(() => {});
      throw new Error("Couldn't start a chat in this project");
    });
  }
  rememberChat({ chat, messages: [] });
  chatCreated.emit(chat);
  startSendStream({ chatId: id, history: [], request: first, userMessage: unsavedUserMessage(id, first) });
}
