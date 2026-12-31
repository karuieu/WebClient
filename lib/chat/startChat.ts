import { type Chat, createChat, deleteChat, ensureChatModelAvailable } from "@/lib/chat/chat";
import { startSendStream, unsavedUserMessage } from "@/lib/chat/chatStream";
import { rememberChat } from "@/lib/chat/openedChats";
import { chatCreated } from "@/lib/core/events";
import { assignChatToProject } from "@/lib/projects/projects";
import type { TurnRequest } from "@/lib/chat/chat";

interface ChatPlace {
  projectId?: string;
  memoryEnabled: boolean;
}

export async function createChatIn(
  id: string,
  { projectId, memoryEnabled }: ChatPlace,
  title?: string,
): Promise<Chat> {
  const chat = { ...(await createChat(id, memoryEnabled, title)), project_id: projectId };
  if (projectId) {
    // A chat left outside the project would get the user's memory instead of the project's, so it goes rather
    // than stays.
    await assignChatToProject(projectId, id).catch(async () => {
      await deleteChat(id).catch(() => {});
      throw new Error("Couldn't start a chat in this project");
    });
  }
  return chat;
}

export async function startChat(id: string, first: TurnRequest, place: ChatPlace): Promise<void> {
  await ensureChatModelAvailable(first.model);
  const chat = await createChatIn(id, place);
  rememberChat({ chat, messages: [] });
  chatCreated.emit(chat);
  startSendStream({ chatId: id, history: [], request: first, userMessage: unsavedUserMessage(id, first) });
}
