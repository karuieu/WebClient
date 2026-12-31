import { requireAesKey } from "@/lib/account/session";
import { chatFiles } from "@/lib/artifacts/chatFiles";
import {
  appendMessages,
  type Chat,
  deleteChat,
  ensureChatModelAvailable,
  getChat,
  type Message,
  MessageSaveError,
  type NewMessage,
  type TurnRequest,
} from "@/lib/chat/chat";
import { startSendStream, unsavedUserMessage } from "@/lib/chat/chatStream";
import { saveChatSummary } from "@/lib/chat/compression";
import { markProcessed } from "@/lib/chat/memory";
import { type OpenedChat, rememberChat } from "@/lib/chat/openedChats";
import { openPhoto } from "@/lib/chat/photos";
import { createChatIn } from "@/lib/chat/startChat";
import { chatCreated } from "@/lib/core/events";
import type { ArtifactReference } from "@/lib/messages/artifactReference";
import { packMessageContent, parseMessageContent } from "@/lib/messages/vision";

// The server takes up to 50 messages and 48 MiB in one request, and a character can take four bytes once sealed.
const MAX_BATCH_MESSAGES = 50;
const MAX_BATCH_CHARACTERS = 10_000_000;

const TITLE_PREFIX = "Branch of ";

function branchTitle(title: string): string {
  return title.startsWith(TITLE_PREFIX) ? title : TITLE_PREFIX + title;
}

interface Copy {
  from: string;
  to: string;
  artifactPaths: ReadonlySet<string>;
}

// A mention of an artifact follows it into the copy, unless the artifact was made after the branch.
function mentionsIn(copy: Copy, artifacts?: ArtifactReference[]): ArtifactReference[] | undefined {
  return artifacts?.map((artifact) =>
    artifact.chatId === copy.from && copy.artifactPaths.has(artifact.path)
      ? { ...artifact, chatId: copy.to }
      : artifact
  );
}

async function copyOf(message: Message, copy: Copy): Promise<NewMessage> {
  const { role, content, model, provider, tokens } = message;
  if (role === "assistant") return { role, content, model, provider, tokens };

  const { text, images, files, skill, artifacts } = parseMessageContent(content);
  const photos: { id: string; data: string }[] = [];
  const copiedImages = await Promise.all(images.map(async (image) => {
    if ("data" in image) return image;
    const photo = { id: crypto.randomUUID(), data: await openPhoto(message.chat_id, message.id, image) };
    photos.push(photo);
    return { ...image, id: photo.id };
  }));
  return {
    role,
    content: packMessageContent(text, copiedImages, files, skill, mentionsIn(copy, artifacts)),
    model,
    tokens,
    photos,
  };
}

function sizeOf({ content, photos = [] }: NewMessage): number {
  return photos.reduce((sum, photo) => sum + photo.data.length, content.length);
}

// Each message is sealed again, because its ciphertext is bound to its chat and its id.
async function appendCopies(key: CryptoKey, messages: Message[], copy: Copy): Promise<Message[]> {
  const saved: Message[] = [];
  let batch: NewMessage[] = [];
  let size = 0;
  const flush = async () => {
    if (batch.length) saved.push(...await appendMessages(copy.to, key, batch));
    batch = [];
    size = 0;
  };
  for (const message of messages) {
    const next = await copyOf(message, copy);
    if (batch.length === MAX_BATCH_MESSAGES || size + sizeOf(next) > MAX_BATCH_CHARACTERS) await flush();
    batch.push(next);
    size += sizeOf(next);
  }
  await flush();
  return saved;
}

async function fillBranch(source: Chat, chat: Chat, messages: Message[]): Promise<OpenedChat> {
  const key = await requireAesKey();
  const artifactPaths = new Set(chatFiles(messages).keys());
  const saved = await appendCopies(key, messages, { from: source.id, to: chat.id, artifactPaths });
  const last = saved.at(-1);
  // Memory learns from these messages in the source chat.
  if (last) await markProcessed([{ chatId: chat.id, through: last.created_at }]);

  const covered = messages.findIndex((message) => message.id === source.summary_up_to_message_id);
  if (!source.summary || covered < 0) return { chat, messages: saved };
  const boundary = saved[covered].id;
  await saveChatSummary(key, chat.id, source.summary, boundary);
  return {
    chat: { ...chat, summary: source.summary, summary_up_to_message_id: boundary },
    messages: saved,
  };
}

/** Copies the shown messages into a new chat, which stays in the project of the source. */
export async function branchChat(sourceId: string, shown: Message[]): Promise<OpenedChat> {
  const source = await getChat(sourceId);
  const messages = shown.filter((message) => !message.decryptionFailed);
  const chat = await createChatIn(
    crypto.randomUUID(),
    { projectId: source.project_id, memoryEnabled: source.memory_enabled },
    messages.length ? branchTitle(source.title) : undefined,
  );
  let branch: OpenedChat;
  try {
    branch = await fillBranch(source, chat, messages);
  } catch (error) {
    await deleteChat(chat.id).catch(() => {});
    throw error instanceof MessageSaveError ? error.cause : error;
  }
  rememberChat(branch);
  chatCreated.emit(branch.chat);
  return branch;
}

/** Asks the changed question in a branch that has the messages before it. */
export async function askInBranch(sourceId: string, shown: Message[], request: TurnRequest): Promise<Chat> {
  await ensureChatModelAvailable(request.model);
  const { chat, messages } = await branchChat(sourceId, shown);
  const artifactPaths = new Set(chatFiles(messages).keys());
  const copy = { from: sourceId, to: chat.id, artifactPaths };
  const asked = { ...request, artifacts: mentionsIn(copy, request.artifacts) };
  startSendStream({
    chatId: chat.id,
    history: messages,
    request: asked,
    userMessage: unsavedUserMessage(chat.id, asked),
  });
  return chat;
}
