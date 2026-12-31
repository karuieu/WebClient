import { getUser, requireAesKey } from "@/lib/account/session";
import { decryptField, encryptField, fieldAad, messageAad } from "@/lib/account/crypto";
import { getProject, listProjectFiles, listProjectMemory, readProjectFiles } from "@/lib/projects/projects";
import { isPdf, saveArtifactsToLibrary } from "@/lib/projects/projectFiles";
import { chatFileIndex, collapseOldVersions, resolveChatArtifacts } from "@/lib/artifacts/chatFiles";
import { readReferencedArtifacts, type ReferencedArtifact } from "@/lib/artifacts/referencedArtifacts";
import {
  applyLiveMemoryEdit,
  applyProjectMemoryEdit,
  getMemoryFilesForChat,
  getMemorySettings,
  getYouFilesForProject,
  type LiveMemoryEdit,
  type MemoryFileForChat,
} from "@/lib/chat/memory";
import {
  reasoningOf,
  removeBlocks,
  STOPPED_NOTICE,
  stripReasoning,
  UI_STEP_TAGS,
} from "@/lib/messages/blocks";
import { DATA_FILE_MIME, unpackData } from "@/lib/messages/dataFiles";
import {
  codeRunContext,
  extensionPageContext,
  isUnverifiedAnswer,
  lastToolCallFailure,
  parseMessageBlocks,
  unverifiedAnswerContext,
} from "@/lib/messages/messageBlocks";
import { getCustomInstructionsContext } from "@/lib/chat/customInstructions";
import { chatChanged, type OpenedChat, refreshChat } from "@/lib/chat/openedChats";
import { type RawMessage, readMessageRows } from "@/lib/chat/messageRows";
import { dropUnsaved, forgetPhotos, holdUnsaved, openPhoto, sealPhoto } from "@/lib/chat/photos";
import { type CodeFile, codeSession, type CodeSession } from "@/lib/code/codeSession";
import { python } from "@/lib/code/python";
import { getSkillsForChat } from "@/lib/chat/skills";
import { stripToolCalls } from "@/lib/messages/streamTags";
import { resolveReasoningEffort } from "@/lib/models/reasoning";
import {
  availableModelInfo,
  contextBudgetFor,
  type E2EStreamOptions,
  streamE2EChat,
} from "@/lib/chat/inference";
import { type AnswerActivity } from "@/lib/chat/answerTools";
import { getModelProvider, type ProviderId } from "@/lib/models/providers";
import type { ModelType } from "@/lib/models/catalog";
import {
  clearChatSummary,
  type CompressionOutcome,
  type CompressionQuota,
  compressionRequired,
  getCompressionQuota,
  maybeCompressChat,
} from "@/lib/chat/compression";
import { afterSummary, type ChatTurn, type HistoryMessage } from "@/lib/messages/conversation";
import { statusOf } from "@/lib/core/errors";
import {
  type ChatFile,
  type ChatImage,
  IMAGES_UNSUPPORTED_NOTE,
  modelSupportsImages,
  packMessageContent,
  parseMessageContent,
  turnContentForAI,
} from "@/lib/messages/vision";
import type { SkillReference } from "@/lib/messages/skillInvocation";
import type { ArtifactReference } from "@/lib/messages/artifactReference";
import { apiJSON } from "@/lib/core/api";

export interface Chat {
  id: string;
  title: string;
  starred: boolean;
  memory_enabled: boolean;
  project_id?: string;
  brief?: string;
  summary?: string;
  summary_up_to_message_id?: string;
  created_at: string;
  updated_at: string;
}

export interface Message {
  id: string;
  chat_id: string;
  role: "user" | "assistant";
  content: string;
  model?: string;
  provider?: string;
  variant_group?: string;
  pinned: boolean;
  tokens: number;
  created_at: string;
  decryptionFailed?: boolean;
}

export interface TurnRequest {
  content: string;
  model: ModelType;
  webSearch: boolean;
  images: ChatImage[];
  files: ChatFile[];
  skill?: SkillReference;
  artifacts?: ArtifactReference[];
}

export interface TurnListeners {
  onToken: (token: string) => void;
  onActivity?: (activity: AnswerActivity) => void;
  signal?: AbortSignal;
}

export const UNDECRYPTABLE_PLACEHOLDER = "(unable to decrypt)";
export const INCOGNITO_CHAT_ID = "incognito";

function requireProvider(modelId: string): ProviderId {
  const provider = getModelProvider(modelId);
  if (!provider) throw new Error(`Model "${modelId}" is not available from any provider`);
  return provider;
}

export function stripHiddenBlocks(content: string, role: ChatTurn["role"] = "assistant"): string {
  const stripped = stripReasoning(removeBlocks(content, [...UI_STEP_TAGS, "memory_write"]));
  return role === "assistant" ? stripToolCalls(stripped) : stripped;
}

function requireAnswer(content: string): void {
  const parsed = parseMessageBlocks(content);
  const stoppedAfterWork = content.includes(STOPPED_NOTICE) &&
    parsed.steps.some((step) => step.kind !== "notice");
  if (parsed.answer.trim() || stoppedAfterWork) return;
  throw new Error(lastToolCallFailure(content) ?? "The model returned an empty response");
}

function requireImageSupport({ model, images }: TurnRequest): void {
  if (images.length > 0 && !modelSupportsImages(model)) throw new Error(IMAGES_UNSUPPORTED_NOTE);
}

function isReadable(turn: ChatTurn): boolean {
  return turn.content.trim() !== UNDECRYPTABLE_PLACEHOLDER;
}

function turnsForAI(chatId: string, turns: FiledTurn[], model: ModelType) {
  return collapseOldVersions(turns.filter(isReadable)).map((turn, index, all) => {
    const { id } = turn;
    const { content, images } = turnContentForAI(
      stripHiddenBlocks(turn.content, turn.role),
      modelSupportsImages(model),
      id === undefined ? undefined : (photo) => openPhoto(chatId, id, photo),
    );
    const answer = turn.role === "user" ? all[index + 1] : undefined;
    const answerContext = answer?.role === "assistant"
      ? extensionPageContext(answer.content) + codeRunContext(answer.content)
      : "";
    const unverified = turn.role === "assistant" && isUnverifiedAnswer(turn.content);
    const ownAnswer = turn.role === "assistant" && turn.model === model && !unverified;
    const reasoning = ownAnswer ? reasoningOf(turn.content) : "";
    return {
      role: turn.role,
      content: unverified ? unverifiedAnswerContext(content) : content + answerContext,
      ...(images && images.length > 0 ? { images } : {}),
      ...(reasoning ? { reasoning } : {}),
    };
  });
}

function isSummarisable(message: HistoryMessage): boolean {
  return !message.decryptionFailed &&
    isReadable(message) &&
    !(message.role === "assistant" && isUnverifiedAnswer(message.content));
}

function summarisableTurns(messages: HistoryMessage[]): { turns: ChatTurn[]; ids: string[] } {
  const kept = collapseOldVersions(messages.filter(isSummarisable));
  return {
    turns: kept.map((message) => ({
      role: message.role,
      content: turnContentForAI(stripHiddenBlocks(message.content, message.role), false).content,
    })),
    ids: kept.map((message) => message.id),
  };
}

function summaryBoundary(chat: TurnChat | null): string | undefined {
  return chat?.summary ? chat.summary_up_to_message_id : undefined;
}

async function sinceSummary(
  key: CryptoKey,
  chatId: string,
  chat: TurnChat | null,
  history: HistoryMessage[],
): Promise<{ history: HistoryMessage[]; summary: string }> {
  const cut = afterSummary(history, summaryBoundary(chat));
  if (!cut.valid) await clearChatSummary(key, chatId).catch(() => {});
  return { history: cut.messages, summary: cut.valid ? (chat?.summary ?? "") : "" };
}

interface RawChat {
  id: string;
  encrypted_title: string;
  encrypted_brief?: string;
  encrypted_summary?: string;
  summary_up_to_message_id?: string;
  starred: boolean;
  memory_enabled: boolean;
  project_id?: string;
  created_at: string;
  updated_at: string;
}

async function decryptOptional(key: CryptoKey, envelope: string | undefined, aad: string): Promise<string> {
  return envelope ? decryptField(key, envelope, aad).catch(() => "") : "";
}

async function decryptChat(key: CryptoKey, raw: RawChat): Promise<Chat> {
  const [title, summary, brief] = await Promise.all([
    decryptField(key, raw.encrypted_title, fieldAad("chat-title", raw.id))
      .catch(() => UNDECRYPTABLE_PLACEHOLDER),
    decryptOptional(
      key,
      raw.encrypted_summary,
      fieldAad("chat-summary", raw.id, raw.summary_up_to_message_id ?? ""),
    ),
    decryptOptional(key, raw.encrypted_brief, fieldAad("chat-brief", raw.id)),
  ]);
  return {
    id: raw.id,
    title,
    brief: brief || undefined,
    starred: raw.starred,
    memory_enabled: raw.memory_enabled,
    project_id: raw.project_id,
    summary: summary && raw.summary_up_to_message_id ? summary : undefined,
    summary_up_to_message_id: raw.summary_up_to_message_id,
    created_at: raw.created_at,
    updated_at: raw.updated_at,
  };
}

async function decryptMessageRow(key: CryptoKey, raw: RawMessage): Promise<Message> {
  const aad = messageAad(raw.chat_id, raw.id, raw.role);
  const decrypted = await decryptField(key, raw.encrypted_content, aad).then(
    (content) => ({ content }),
    () => ({ content: UNDECRYPTABLE_PLACEHOLDER, decryptionFailed: true }),
  );
  return {
    ...decrypted,
    id: raw.id,
    chat_id: raw.chat_id,
    role: raw.role,
    model: raw.model,
    provider: raw.provider,
    variant_group: raw.variant_group,
    pinned: raw.pinned,
    tokens: raw.tokens ?? 0,
    created_at: raw.created_at,
  };
}

export async function getChats(): Promise<Chat[]> {
  const key = await requireAesKey();
  const raw = await apiJSON<RawChat[]>("/api/chats", { method: "GET" });
  return Promise.all(raw.map((c) => decryptChat(key, c)));
}

export async function getChat(id: string): Promise<Chat> {
  const key = await requireAesKey();
  const raw = await apiJSON<RawChat>(`/api/chats/${id}`, { method: "GET" });
  return decryptChat(key, raw);
}

export async function createChat(browserChosenId: string, memoryEnabled: boolean): Promise<Chat> {
  const key = await requireAesKey();
  const encrypted_title = await encryptField(key, "New chat", fieldAad("chat-title", browserChosenId));
  const raw = await apiJSON<RawChat>("/api/chats", {
    method: "POST",
    body: JSON.stringify({ id: browserChosenId, encrypted_title, memory_enabled: memoryEnabled }),
  });
  return decryptChat(key, raw);
}

export async function ensureChatModelAvailable(model: ModelType): Promise<void> {
  await availableModelInfo(model, requireProvider(model));
}

export async function starChat(id: string): Promise<{ starred: boolean }> {
  return apiJSON<{ starred: boolean }>(`/api/chats/${id}/star`, { method: "PATCH" });
}

export async function setChatMemory(id: string, enabled: boolean): Promise<{ memory_enabled: boolean }> {
  const saved = await apiJSON<{ memory_enabled: boolean }>(`/api/chats/${id}/memory`, {
    method: "PATCH",
    body: JSON.stringify({ memory_enabled: enabled }),
  });
  chatChanged(id, (entry) => ({ ...entry, chat: { ...entry.chat, memory_enabled: enabled } }));
  return saved;
}

export async function renameChat(id: string, title: string): Promise<Chat> {
  const key = await requireAesKey();
  const encrypted_title = await encryptField(key, title, fieldAad("chat-title", id));
  const raw = await apiJSON<RawChat>(`/api/chats/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ encrypted_title }),
  });
  chatChanged(id, (entry) => ({ ...entry, chat: { ...entry.chat, title } }));
  return decryptChat(key, raw);
}

export async function setChatBrief(id: string, brief: string): Promise<void> {
  const key = await requireAesKey();
  const encrypted_brief = brief ? await encryptField(key, brief, fieldAad("chat-brief", id)) : "";
  await apiJSON<void>(`/api/chats/${id}/brief`, {
    method: "PATCH",
    body: JSON.stringify({ encrypted_brief }),
  });
}

export async function deleteChat(id: string): Promise<void> {
  await apiJSON<void>(`/api/chats/${id}`, { method: "DELETE" });
  chatChanged(id);
  forgetPhotos(id);
}

export async function loadChat(id: string): Promise<OpenedChat> {
  try {
    return await refreshChat(id, async () => {
      const [messages, chat] = await Promise.all([getMessages(id), getChat(id)]);
      return { chat, messages };
    });
  } catch (error) {
    if (statusOf(error) === 404) {
      chatChanged(id);
      forgetPhotos(id);
    }
    throw error;
  }
}

export async function getMessages(chatId: string): Promise<Message[]> {
  const key = await requireAesKey();
  const raw = await apiJSON<RawMessage[]>(`/api/chats/${chatId}/messages`, { method: "GET" });
  return Promise.all(raw.map((m) => decryptMessageRow(key, m)));
}

export async function readChatMessages(chatIds: string[]): Promise<Map<string, Message[]>> {
  const key = await requireAesKey();
  const rows = await readMessageRows(chatIds);
  const decrypted = [...rows].map(async ([id, messages]): Promise<[string, Message[]]> => [
    id,
    await Promise.all(messages.map((message) => decryptMessageRow(key, message))),
  ]);
  return new Map(await Promise.all(decrypted));
}

interface NewMessage {
  role: "user" | "assistant";
  content: string;
  model?: string;
  provider?: string;
  variant_group?: string;
  tokens?: number;
  photos?: AttachedPhoto[];
}

export class MessageSaveError extends Error {
  constructor(readonly messages: Message[], readonly retry: () => Promise<Message[]>, cause: unknown) {
    super("Couldn't save this reply. Copy it before reloading, or retry saving.", { cause });
    this.name = "MessageSaveError";
  }
}

async function appendMessages(
  chatId: string,
  key: CryptoKey,
  inputs: NewMessage[],
  discard: string[] = [],
): Promise<Message[]> {
  const sealed = await Promise.all(
    inputs.map(async (input) => {
      const id = crypto.randomUUID();
      const sealedPhotos = await Promise.all(
        (input.photos ?? []).map((photo) => sealPhoto(key, chatId, id, photo.id, photo.data)),
      );
      const row = {
        id,
        role: input.role,
        encrypted_content: await encryptField(key, input.content, messageAad(chatId, id, input.role)),
        model: input.model,
        provider: input.provider,
        variant_group: input.variant_group,
        tokens: input.tokens,
        ...(sealedPhotos.length ? { photo_ids: sealedPhotos.map((photo) => photo.id) } : {}),
      };
      return { row, photos: sealedPhotos };
    }),
  );
  const photos = sealed.flatMap((message) => message.photos);
  const batch = JSON.stringify({
    messages: sealed.map((message) => message.row),
    ...(discard.length > 0 ? { discard } : {}),
  });
  const requestBody = (): string | FormData => {
    if (photos.length === 0) return batch;
    const form = new FormData();
    form.append("batch", batch);
    for (const { id, sealed } of photos) form.append(id, new Blob([sealed]));
    return form;
  };
  const persist = async (): Promise<Message[]> => {
    const raw = await apiJSON<RawMessage[]>(`/api/chats/${chatId}/messages/batch`, {
      method: "POST",
      body: requestBody(),
    });
    const saved = await Promise.all(raw.map((r) => decryptMessageRow(key, r)));
    for (const photo of photos) photo.remember();
    chatChanged(chatId, (entry) => ({
      ...entry,
      messages: [...entry.messages.filter((m) => !discard.includes(m.id)), ...saved],
    }));
    return saved;
  };
  const pending: Message[] = inputs.map((input, i) => ({
    role: input.role,
    content: input.content,
    model: input.model,
    provider: input.provider,
    variant_group: input.variant_group,
    tokens: input.tokens ?? 0,
    id: sealed[i].row.id,
    chat_id: chatId,
    pinned: false,
    created_at: new Date().toISOString(),
  }));
  const reconcileThenPersist = async (): Promise<Message[]> => {
    const existing = await getMessages(chatId);
    const committed = pending.map((message) =>
      existing.find(
        (row) =>
          row.id === message.id &&
          row.role === message.role &&
          row.content === message.content,
      )
    );
    if (!committed.every((message) => message !== undefined)) return persist();
    chatChanged(chatId);
    return committed;
  };
  try {
    return await persist();
  } catch (error) {
    throw new MessageSaveError(pending, reconcileThenPersist, error);
  }
}

interface ProjectTurn {
  context: string;
  memoryFiles: MemoryFileForChat[];
  memoryWrites: boolean;
  applyMemoryEdit: (edit: LiveMemoryEdit) => Promise<boolean>;
  project: NonNullable<E2EStreamOptions["project"]>;
  skillIds: string[];
  saveArtifacts: (content: string) => Promise<string>;
}

// What a turn reads of its chat, which a chat that isn't saved yet has too.
type TurnChat = Pick<Chat, "memory_enabled" | "project_id" | "summary" | "summary_up_to_message_id">;

async function projectTurn(chat: TurnChat | null): Promise<ProjectTurn | null> {
  const projectId = chat?.project_id;
  if (!projectId) return null;
  const saveArtifacts = (content: string): Promise<string> => saveArtifactsToLibrary(projectId, content);
  try {
    const [project, listing] = await Promise.all([getProject(projectId), listProjectFiles(projectId)]);
    const { settings } = project;

    const [memory, you] = await Promise.all([
      settings.memory ? listProjectMemory(projectId) : Promise.resolve([]),
      settings.you === "live" ? getYouFilesForProject() : Promise.resolve([]),
    ]);
    return {
      context: [`Project: ${project.name}`, project.goal && `Goal: ${project.goal}`]
        .filter(Boolean)
        .join("\n"),
      memoryFiles: [
        ...you.map((file) => ({ ...file, category: "You", readOnly: true })),
        ...memory.map((file) => ({
          id: file.id,
          category: "Memory",
          name: file.name,
          description: file.description,
          content: file.content,
          updatedAt: file.updated_at,
        })),
      ],
      memoryWrites: settings.memory,
      applyMemoryEdit: applyProjectMemoryEdit(projectId),
      project: {
        files: listing.files.map((file) => ({
          id: file.id,
          path: file.path,
          size: file.size,
          preview: file.preview,
        })),
        read: (ids) => readProjectFiles(projectId, listing.files.filter((file) => ids.includes(file.id))),
        connectorIds: settings.connectorIds,
      },
      skillIds: settings.skillIds,
      saveArtifacts,
    };
  } catch {
    return {
      context: "",
      memoryFiles: [],
      memoryWrites: false,
      applyMemoryEdit: async () => false,
      project: { files: [], read: async () => new Map(), connectorIds: [] },
      skillIds: [],
      saveArtifacts,
    };
  }
}

function usesOwnMemory(chat: TurnChat | null): boolean {
  return chat?.memory_enabled === true && !chat.project_id;
}

const artifactSources = {
  messages: getMessages,
  projectId: async (chatId: string) => (await getChat(chatId)).project_id,
};

export async function readReferencedArtifact(reference: ArtifactReference): Promise<ReferencedArtifact> {
  const [artifact] = await readReferencedArtifacts([reference], artifactSources);
  return artifact;
}

async function referencedArtifactsFor(
  history: HistoryMessage[],
  selected?: ArtifactReference[],
): Promise<ReferencedArtifact[]> {
  const earlier = selected ? undefined : history.findLast(
    (message) => message.role === "user" && parseMessageContent(message.content).artifacts,
  );
  const artifacts = selected ?? (earlier && parseMessageContent(earlier.content).artifacts);
  if (!artifacts?.length) return [];
  const resolved = await readReferencedArtifacts(artifacts, artifactSources);
  const missing = selected && resolved.find((artifact) => !artifact.current);
  if (missing) {
    throw new Error(
      `Couldn't load “${missing.reference.title}”. Try again or remove the artifact from your message.`,
    );
  }
  return resolved;
}

type TurnContext = Pick<
  E2EStreamOptions,
  | "modelInfo"
  | "displayName"
  | "projectContext"
  | "conversationSummary"
  | "memoryFiles"
  | "skills"
  | "forcedSkill"
  | "customInstructions"
  | "memoryWrites"
  | "connectors"
  | "project"
  | "chatFiles"
  | "referencedArtifacts"
  | "applyMemoryEdit"
>;

interface SavedChatTurn {
  context: TurnContext;
  history: HistoryMessage[];
  project: ProjectTurn | null;
  memoryWrites: boolean;
}

async function loadSavedChatTurn(
  key: CryptoKey,
  chatId: string,
  model: ModelType,
  history: HistoryMessage[],
  skill: SkillReference | undefined,
  selectedArtifacts: ArtifactReference[] | undefined,
  unsavedChat: TurnChat | undefined,
): Promise<SavedChatTurn> {
  const artifactsLoad = referencedArtifactsFor(history, selectedArtifacts);
  const instructionsLoad = getCustomInstructionsContext();
  let chatLoad: Promise<TurnChat | null>;
  if (unsavedChat) chatLoad = Promise.resolve(unsavedChat);
  else chatLoad = skill ? getChat(chatId) : getChat(chatId).catch(() => null);
  const projectLoad = chatLoad.then(projectTurn);
  const ownMemoryLoad = chatLoad.then(usesOwnMemory, () => false);
  const [
    modelInfo,
    since,
    project,
    ownMemoryFiles,
    usesMemory,
    skills,
    customInstructions,
    artifacts,
  ] = await Promise.all([
    availableModelInfo(model, requireProvider(model)),
    chatLoad.then((chat) => sinceSummary(key, chatId, chat, history)),
    projectLoad,
    getMemoryFilesForChat(ownMemoryLoad),
    ownMemoryLoad,
    getSkillsForChat(projectLoad.then((p) => p?.skillIds), skill ? "required" : "optional"),
    instructionsLoad,
    artifactsLoad,
  ]);
  return {
    history: since.history,
    project,
    memoryWrites: project ? project.memoryWrites : usesMemory && getMemorySettings().enabled,
    context: {
      modelInfo,
      displayName: getUser()?.display_name ?? "",
      projectContext: project?.context ?? "",
      conversationSummary: since.summary,
      memoryFiles: project ? project.memoryFiles : ownMemoryFiles,
      skills,
      ...(skill ? { forcedSkill: skill } : {}),
      customInstructions,
      project: project?.project,
      chatFiles: project ? undefined : chatFileIndex(history),
      ...(artifacts.length ? { referencedArtifacts: artifacts } : {}),
    },
  };
}

interface AnswerOptions extends TurnListeners {
  webSearch: boolean;
}

type AttachedPhoto = { id: string; data: string };

type FiledTurn = ChatTurn & { id?: string };

function codeFilesOf(chatId: string, turns: FiledTurn[]): CodeFile[] {
  const files = new Map<string, CodeFile>();
  for (const { role, content, id: messageId = "" } of turns) {
    const addStored = ({ id, name }: { id: string; name: string }): void => {
      const open = () => openPhoto(chatId, messageId, { id, name, mime: DATA_FILE_MIME }).then(unpackData);
      files.set(name, { name, open });
    };
    if (role === "assistant") {
      for (const step of parseMessageBlocks(content).steps) if (step.kind === "code") step.files.forEach(addStored);
      continue;
    }
    const parsed = parseMessageContent(content);
    for (const { name, content: text } of parsed.files) {
      // What a PDF holds here is its text, not the file.
      if (!isPdf(name, "")) files.set(name, { name, open: async () => new TextEncoder().encode(text) });
    }
    for (const file of parsed.dataFiles ?? []) {
      if ("id" in file) addStored(file);
      else files.set(file.name, { name: file.name, open: () => unpackData(file.data) });
    }
  }
  return [...files.values()];
}

interface AnswerCode {
  session: CodeSession;
  made: AttachedPhoto[];
}

// The whole chat's files, also those from before its summary.
function answerCode(chatId: string, turns: FiledTurn[], signal?: AbortSignal): AnswerCode | null {
  const open = python();
  const files = open ? codeFilesOf(chatId, turns) : [];
  if (!open || files.length === 0) return null;
  const made: AttachedPhoto[] = [];
  const keep = (id: string, data: string): void => {
    made.push({ id, data });
    holdUnsaved(chatId, id, data);
  };
  return { session: codeSession({ open, files, keep, signal }), made };
}

export interface Answer {
  content: string;
  // Charts and files its code made.
  photos: AttachedPhoto[];
  provider: string;
  inputTokens: number;
  outputTokens: number;
}

async function streamAnswer(
  chatId: string,
  model: ModelType,
  turns: FiledTurn[],
  context: TurnContext,
  options: AnswerOptions,
  code: AnswerCode | null,
): Promise<Answer> {
  const { onToken, onActivity, webSearch, signal } = options;
  try {
    const answer = await streamE2EChat(
      {
        provider: requireProvider(model),
        model,
        turns: turnsForAI(chatId, turns, model),
        ...context,
        webSearch,
        reasoningEffort: resolveReasoningEffort(model),
        onActivity,
        ...(code ? { code: code.session } : {}),
        signal,
      },
      onToken,
    );
    requireAnswer(answer.text);
    return {
      content: answer.text,
      photos: code?.made ?? [],
      provider: answer.provider,
      inputTokens: answer.inputTokens,
      outputTokens: answer.outputTokens,
    };
  } catch (error) {
    dropUnsaved((code?.made ?? []).map(({ id }) => id));
    throw error;
  } finally {
    code?.session.close();
  }
}

export async function answerMessage(
  chatId: string,
  history: HistoryMessage[],
  request: TurnRequest,
  listeners: TurnListeners,
  unsavedChat?: TurnChat,
): Promise<Answer> {
  requireImageSupport(request);
  const key = await requireAesKey();
  const turn = await loadSavedChatTurn(
    key,
    chatId,
    request.model,
    history,
    request.skill,
    request.artifacts,
    unsavedChat,
  );
  const { project } = turn;
  const context: TurnContext = {
    ...turn.context,
    memoryWrites: turn.memoryWrites,
    ...(getMemorySettings().liveWrites
      ? { applyMemoryEdit: project ? project.applyMemoryEdit : applyLiveMemoryEdit }
      : {}),
    connectors: true,
  };

  const { content, model, images, files, skill, artifacts } = request;
  const prompt = packMessageContent(content, images, files, skill, artifacts);
  const answer = await streamAnswer(
    chatId,
    model,
    [...turn.history, { role: "user", content: prompt }],
    context,
    { ...listeners, webSearch: request.webSearch },
    answerCode(chatId, [...history, { role: "user", content: prompt }], listeners.signal),
  );

  if (!project) return { ...answer, content: resolveChatArtifacts(answer.content, history) };
  if (isUnverifiedAnswer(answer.content)) return answer;
  return { ...answer, content: await project.saveArtifacts(answer.content) };
}

export async function sendMessage(
  chatId: string,
  history: HistoryMessage[],
  request: TurnRequest,
  listeners: TurnListeners,
  discard: string[] = [],
): Promise<Message[]> {
  const key = await requireAesKey();
  const answer = await answerMessage(chatId, history, request, listeners);
  const { content, model, images, files, skill, artifacts } = request;
  const photos = images.map(({ name, mime, data }) => ({
    photo: { id: crypto.randomUUID(), name, mime },
    data,
  }));
  const stored: AttachedPhoto[] = photos.map(({ photo, data }) => ({ id: photo.id, data }));
  const storedFiles = files.map((file) => {
    if ("content" in file) return file;
    const { data, ...dataFile } = file;
    const id = crypto.randomUUID();
    stored.push({ id, data });
    return { ...dataFile, id };
  });
  return appendMessages(
    chatId,
    key,
    [
      {
        role: "user",
        content: packMessageContent(content, photos.map(({ photo }) => photo), storedFiles, skill, artifacts),
        photos: stored,
        model,
        tokens: answer.inputTokens,
      },
      {
        role: "assistant",
        content: answer.content,
        photos: answer.photos,
        model,
        provider: answer.provider,
        tokens: answer.outputTokens,
      },
    ],
    discard,
  );
}

const INCOGNITO_CONTEXT: TurnContext = {
  displayName: "",
  projectContext: "",
  conversationSummary: "",
  memoryFiles: [],
  skills: [],
  customInstructions: "",
  memoryWrites: false,
  connectors: false,
};

export async function sendIncognitoMessage(
  history: ChatTurn[],
  request: TurnRequest,
  listeners: TurnListeners,
): Promise<Message[]> {
  requireImageSupport(request);
  const { content, model, images, files, webSearch } = request;
  const prompt = packMessageContent(content, images, files);
  const answer = await streamAnswer(
    INCOGNITO_CHAT_ID,
    model,
    [...history, { role: "user", content: prompt }],
    { ...INCOGNITO_CONTEXT, chatFiles: chatFileIndex(history) },
    { ...listeners, webSearch },
    answerCode(INCOGNITO_CHAT_ID, [...history, { role: "user", content: prompt }], listeners.signal),
  );
  const base = { chat_id: INCOGNITO_CHAT_ID, model, pinned: false, created_at: new Date().toISOString() };
  return [
    { ...base, id: crypto.randomUUID(), role: "user", content: prompt, tokens: answer.inputTokens },
    {
      ...base,
      id: crypto.randomUUID(),
      role: "assistant",
      content: resolveChatArtifacts(answer.content, history),
      provider: answer.provider,
      tokens: answer.outputTokens,
    },
  ];
}

export interface RetryTarget {
  chatId: string;
  assistantId: string;
  variantGroup: string | undefined;
  model: ModelType;
  history: HistoryMessage[];
}

export async function answerAgain(
  { chatId, model, history }: Omit<RetryTarget, "variantGroup">,
  listeners: TurnListeners,
): Promise<Answer> {
  const key = await requireAesKey();
  const userMessage = history.findLast((message) => message.role === "user");
  const { skill } = parseMessageContent(userMessage?.content ?? "");
  const turn = await loadSavedChatTurn(key, chatId, model, history, skill, undefined, undefined);
  const answer = await streamAnswer(
    chatId,
    model,
    turn.history,
    { ...turn.context, connectors: false },
    { ...listeners, webSearch: false },
    answerCode(chatId, history, listeners.signal),
  );
  return turn.project ? answer : { ...answer, content: resolveChatArtifacts(answer.content, history) };
}

export async function retryMessage(
  target: RetryTarget,
  listeners: TurnListeners,
): Promise<string> {
  const { chatId, assistantId, variantGroup, model } = target;
  const key = await requireAesKey();
  const answer = await answerAgain(target, listeners);

  const group = variantGroup || crypto.randomUUID();
  if (!variantGroup) {
    await apiJSON<void>(`/api/chats/${chatId}/messages/${assistantId}/variant`, {
      method: "PATCH",
      body: JSON.stringify({ variant_group: group }),
    });
    chatChanged(chatId, (entry) => ({
      ...entry,
      messages: entry.messages.map((m) => (m.id === assistantId ? { ...m, variant_group: group } : m)),
    }));
  }
  await appendMessages(chatId, key, [{
    role: "assistant",
    content: answer.content,
    photos: answer.photos,
    model,
    provider: answer.provider,
    variant_group: group,
    tokens: answer.outputTokens,
  }]);
  return answer.content;
}

/** Versions of one answer share the place of the first; -1 when the message isn't there. */
function placeOf(messages: Message[], id: string | undefined): number {
  const group = messages.find((message) => message.id === id)?.variant_group;
  return messages.findIndex((message) => (group ? message.variant_group === group : message.id === id));
}

export async function invalidateSummaryForMessage(
  chatId: string,
  messageId: string,
  messages: Message[],
): Promise<void> {
  const key = await requireAesKey();
  const chat = await getChat(chatId).catch(() => null);
  if (!chat?.summary) return;
  const boundary = placeOf(messages, chat.summary_up_to_message_id);
  const changed = placeOf(messages, messageId);
  const outside = boundary !== -1 && changed > boundary;
  if (!outside) await clearChatSummary(key, chatId).catch(() => {});
}

export async function compressChatNow(
  chatId: string,
  model: ModelType,
  history: HistoryMessage[],
): Promise<CompressionOutcome> {
  const key = await requireAesKey();
  const [chat, budget] = await Promise.all([getChat(chatId), contextBudgetFor(model)]);
  const cut = afterSummary(history, summaryBoundary(chat));
  const { turns, ids } = summarisableTurns(cut.messages);
  return maybeCompressChat({
    key,
    chatId,
    modelId: model,
    turns,
    messageIds: ids,
    previousSummary: cut.valid ? (chat.summary ?? "") : "",
    budget,
    tier: getUser()?.tier ?? "free",
  });
}

export async function getCompressionGate(
  chatId: string,
  history: HistoryMessage[],
  model: ModelType,
): Promise<{ required: boolean; quota: CompressionQuota | null }> {
  const budget = await contextBudgetFor(model);
  const tier = getUser()?.tier ?? "free";
  const open = { required: false, quota: null };
  if (!compressionRequired(summarisableTurns(history).turns, budget, tier)) return open;

  const chat = await getChat(chatId).catch(() => null);
  if (!chat) return open;
  const cut = afterSummary(history, summaryBoundary(chat));
  if (!compressionRequired(summarisableTurns(cut.messages).turns, budget, tier)) return open;

  const quota = await getCompressionQuota().catch(() => null);
  return { required: true, quota };
}
