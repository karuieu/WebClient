import { createChat, deleteChat, ensureChatModelAvailable } from "@/lib/chat/chat";
import { startSendStream, unsavedUserMessage } from "@/lib/chat/chatStream";
import { CHAT_CREATED_EVENT, rememberChat } from "@/lib/chat/openedChats";
import { assignChatToProject } from "@/lib/projects/projects";
import type { FirstMessage } from "@/lib/ui/handoff";

/**
 * Creates a chat and starts its first answer, without waiting for the chat's page. The order is fixed: a model an admin
 * turned off leaves no empty chat behind, and the message goes out only once the server knows the chat's project and memory
 * setting, because the answer reads them from there.
 */
export async function startChat(id: string, first: FirstMessage, { projectId, memoryEnabled }: { projectId?: string; memoryEnabled: boolean }): Promise<void> {
  await ensureChatModelAvailable(first.model);
  const chat = { ...(await createChat(id, memoryEnabled)), project_id: projectId };
  if (projectId) {
    // A chat left outside the project would get the user's memory instead of the project's, so it goes rather than stays.
    await assignChatToProject(projectId, id).catch(async () => {
      await deleteChat(id).catch(() => {});
      throw new Error("Couldn't start a chat in this project");
    });
  }
  rememberChat({ chat, messages: [] });
  window.dispatchEvent(new CustomEvent(CHAT_CREATED_EVENT, { detail: chat }));
  startSendStream({ ...first, chatId: id, history: [], userMessage: unsavedUserMessage(id, first) });
}
