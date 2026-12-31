import { backgroundJob } from "@/lib/chat/backgroundJob";
import { type Chat, chatMessagePages, getChats, type Message } from "@/lib/chat/chat";
import { chatMarkdown } from "@/lib/chat/chatMarkdown";
import { photoPages, type PhotoPlace } from "@/lib/chat/photos";
import { downloadBlob } from "@/lib/artifacts/artifacts";
import type { apiJSON } from "@/lib/core/api";
import { breather } from "@/lib/core/breather";
import { throwIfStopped } from "@/lib/core/errors";
import { patientJSON } from "@/lib/core/patientJSON";
import { zipWriter, type ZipWriter } from "@/lib/core/zip";
import { base64ToUint8Array } from "@/lib/account/crypto";
import { parseMessageContent } from "@/lib/messages/vision";
import { getProjects } from "@/lib/projects/projects";

export type ExportProgress = { done: number; total: number; unreadable: number; missingPhotos: number };

export const chatExport = backgroundJob<ExportProgress>();

const FILE_NAME_CHARS = 80;

function uniqueFileName(chat: Chat, taken: Set<string>): string {
  const title = chat.title.replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ").replace(/\s+/g, " ").trim();
  const short = Array.from(title).slice(0, FILE_NAME_CHARS).join("").replace(/[. ]+$/, "");
  const base = `${chat.created_at.slice(0, 10)} ${short || "Untitled"}`;
  let name = base;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n})`;
  taken.add(name.toLowerCase());
  return name;
}

function photoPath(id: string, mime: string): string {
  return `photos/${id}.${mime.split("/")[1]?.replace("jpeg", "jpg").replace(/\W.*$/, "") || "bin"}`;
}

type PhotoFile = { name: string; path: string | null };
type StoredPhotoFile = PhotoPlace & { path: string; mime: string; file: PhotoFile };

// Older messages hold their photos inside; newer ones only name them.
async function addPhotos(
  zip: ZipWriter,
  messages: Message[],
  signal: AbortSignal,
  request: typeof apiJSON,
): Promise<Map<string, PhotoFile[]>> {
  const files = new Map<string, PhotoFile[]>();
  const stored = new Map<string, StoredPhotoFile>();
  for (const message of messages) {
    if (message.role !== "user") continue;
    const photos: PhotoFile[] = [];
    for (const image of parseMessageContent(message.content).images) {
      const file: PhotoFile = { name: image.name || "photo", path: null };
      photos.push(file);
      if ("data" in image) {
        const path = photoPath(crypto.randomUUID(), image.mime);
        const bytes = base64ToUint8Array(image.data.slice(image.data.indexOf(",") + 1));
        await zip.add(path, new Blob([bytes], { type: image.mime }));
        file.path = path;
      } else {
        const { id, mime } = image;
        const path = photoPath(id, mime);
        stored.set(id, { chatId: message.chat_id, messageId: message.id, id, mime, path, file });
      }
    }
    if (photos.length) files.set(message.id, photos);
  }
  if (stored.size === 0) return files;
  for await (const page of photoPages([...stored.values()], request)) {
    throwIfStopped(signal);
    for (const [id, bytes] of page) {
      const photo = stored.get(id);
      if (!photo) continue;
      await zip.add(photo.path, new Blob([bytes], { type: photo.mime }));
      photo.file.path = photo.path;
    }
  }
  return files;
}

function messageRecord(message: Message, photos: PhotoFile[]): Record<string, unknown> {
  const about = {
    id: message.id,
    role: message.role,
    created_at: message.created_at,
    model: message.model || undefined,
    variant_group: message.variant_group || undefined,
    unreadable: message.decryptionFailed,
  };
  if (message.role === "assistant") return { ...about, content: message.content };
  const { text, files, skill, artifacts } = parseMessageContent(message.content);
  return {
    ...about,
    content: text,
    photos: photos.length ? photos : undefined,
    files: files.length ? files : undefined,
    skill,
    artifacts,
  };
}

function chatRecord(
  chat: Chat,
  file: string,
  project: string | undefined,
  messages: Record<string, unknown>[],
): Record<string, unknown> {
  return {
    id: chat.id,
    title: chat.title,
    file,
    project,
    starred: chat.starred,
    created_at: chat.created_at,
    updated_at: chat.updated_at,
    messages,
  };
}

async function writeExport(signal: AbortSignal, report: (progress: ExportProgress) => void): Promise<Blob> {
  const [chats, projects] = await Promise.all([getChats(), getProjects()]);
  if (chats.length === 0) throw new Error("There are no chats to export yet.");
  const byId = new Map(chats.map((chat) => [chat.id, chat]));
  const projectNames = new Map(projects.map((project) => [project.id, project.name]));
  const zip = zipWriter();
  const request = patientJSON(signal);
  const breathe = breather();
  const taken = new Set<string>();
  const records: BlobPart[] = [];
  const progress: ExportProgress = { done: 0, total: chats.length, unreadable: 0, missingPhotos: 0 };
  report({ ...progress });

  for await (const page of chatMessagePages([...byId.keys()], request)) {
    const photos = await addPhotos(zip, [...page.values()].flat(), signal, request);
    const photosOf = (message: Message): PhotoFile[] => photos.get(message.id) ?? [];
    progress.missingPhotos += [...photos.values()].flat().filter((photo) => !photo.path).length;
    for (const [id, messages] of page) {
      throwIfStopped(signal);
      const chat = byId.get(id);
      if (!chat) continue;
      const project = chat.project_id && projectNames.get(chat.project_id);
      const file = `chats/${uniqueFileName(chat, taken)}.md`;
      await zip.add(file, new Blob([chatMarkdown(chat, messages, project, photosOf)]));
      const record = chatRecord(chat, file, project, messages.map((m) => messageRecord(m, photosOf(m))));
      records.push(records.length ? ",\n" : "", new Blob([JSON.stringify(record)]));

      progress.done++;
      progress.unreadable += messages.filter((message) => message.decryptionFailed).length;
      report({ ...progress });
      await breathe();
    }
  }

  const head = `{"format":"karui-chats","version":1,"exported_at":"${new Date().toISOString()}","chats":[\n`;
  await zip.add("chats.json", new Blob([head, ...records, "\n]}\n"]));
  throwIfStopped(signal);
  return zip.finish();
}

export function startChatExport(): Promise<void> {
  return chatExport.start({ done: 0, total: 0, unreadable: 0, missingPhotos: 0 }, async (signal, report) => {
    const file = await writeExport(signal, report);
    downloadBlob(file, `karui-chats-${new Date().toISOString().slice(0, 10)}.zip`);
  });
}
