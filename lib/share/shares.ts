import {
  base64ToUint8Array,
  decryptField,
  encryptBytes,
  encryptField,
  fieldAad,
  importAESKey,
} from "@/lib/account/crypto";
import { requireAesKey } from "@/lib/account/session";
import type { Message } from "@/lib/chat/chat";
import { openPhoto } from "@/lib/chat/photos";
import { apiJSON } from "@/lib/core/api";
import { type Fields, isFields, parseFields } from "@/lib/core/json";
import type { SharedChat } from "@/lib/share/sharedChat";
import { type PhotoToShare, sharedCopy } from "@/lib/share/sharedCopy";
import { newShareKey, sharedChatAad, sharedPhotoAad, shareKeyBytes, shareLink } from "@/lib/share/shareLink";

type OwnerData = {
  key: string;
  attachments: boolean;
  digest: string;
  photos: Record<string, string>;
};

export type Share = {
  id: string;
  chatId: string;
  disabled: boolean;
  expiresAt: string | null;
  createdAt: string;
  link: string | null;
  owner: OwnerData | null;
};

export type ChatContent = { title: string; messages: Message[] };

export type ShareOptions = { expiresAt: Date | null; attachments: boolean };

type RawShare = {
  id: string;
  chat_id: string;
  encrypted_owner: string;
  disabled: boolean;
  expires_at: string | null;
  created_at: string;
};

const ownerAad = (shareId: string, chatId: string): string => fieldAad("share-owner", shareId, chatId);

function photoIds(value: unknown): Record<string, string> {
  if (!isFields(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

function ownerData(fields: Fields | null): OwnerData | null {
  if (typeof fields?.key !== "string" || typeof fields.digest !== "string") return null;
  return {
    key: fields.key,
    attachments: fields.attachments === true,
    digest: fields.digest,
    photos: photoIds(fields.photos),
  };
}

async function openRow(key: CryptoKey, raw: RawShare): Promise<Share> {
  const owner = await decryptField(key, raw.encrypted_owner, ownerAad(raw.id, raw.chat_id)).then(
    (json) => ownerData(parseFields(json)),
    () => null,
  );
  return {
    id: raw.id,
    chatId: raw.chat_id,
    disabled: raw.disabled,
    expiresAt: raw.expires_at,
    createdAt: raw.created_at,
    link: owner && shareLink(raw.id, owner.key),
    owner,
  };
}

export async function listShares(chatId?: string): Promise<Share[]> {
  const [key, rows] = await Promise.all([
    requireAesKey(),
    apiJSON<RawShare[]>(chatId ? `/api/shares?chat_id=${chatId}` : "/api/shares"),
  ]);
  return Promise.all(rows.map((row) => openRow(key, row)));
}

async function digestOf(chat: SharedChat): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(chat)));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function photoData(chatId: string, { messageId, image }: PhotoToShare): Promise<string> {
  return "data" in image ? Promise.resolve(image.data) : openPhoto(chatId, messageId, image);
}

async function sealedForm(
  shareId: string,
  chatId: string,
  owner: OwnerData,
  chat: SharedChat,
  photos: PhotoToShare[],
  uploaded: ReadonlySet<string>,
  fields: Fields,
): Promise<FormData> {
  const [accountKey, key] = await Promise.all([requireAesKey(), importAESKey(shareKeyBytes(owner.key))]);
  const content = await encryptBytes(
    key,
    new TextEncoder().encode(JSON.stringify(chat)),
    sharedChatAad(shareId),
  );
  const form = new FormData();
  form.append("share", JSON.stringify({
    ...fields,
    encrypted_owner: await encryptField(accountKey, JSON.stringify(owner), ownerAad(shareId, chatId)),
    photo_ids: photos.map(({ id }) => id),
  }));
  form.append("content", new Blob([content]));
  for (const photo of photos) {
    if (uploaded.has(photo.id)) continue;
    const data = await photoData(chatId, photo);
    const bytes = base64ToUint8Array(data.slice(data.indexOf(",") + 1));
    form.append(photo.id, new Blob([await encryptBytes(key, bytes, sharedPhotoAad(shareId, photo.id))]));
  }
  return form;
}

const idsOf = (photos: PhotoToShare[]): Record<string, string> =>
  Object.fromEntries(photos.map(({ key, id }) => [key, id]));

export async function createShare(
  chatId: string,
  { title, messages }: ChatContent,
  { expiresAt, attachments }: ShareOptions,
): Promise<Share> {
  const id = crypto.randomUUID();
  const { chat, photos } = sharedCopy(title, messages, attachments, () => crypto.randomUUID());
  const owner = { key: newShareKey(), attachments, digest: await digestOf(chat), photos: idsOf(photos) };
  const body = await sealedForm(id, chatId, owner, chat, photos, new Set(), {
    id,
    chat_id: chatId,
    expires_at: expiresAt?.toISOString() ?? null,
  });
  const raw = await apiJSON<RawShare>("/api/shares", { method: "POST", body });
  return openRow(await requireAesKey(), raw);
}

export async function updateShare({ id, chatId, owner }: Share, { title, messages }: ChatContent): Promise<void> {
  if (!owner) throw new Error("This link can't be updated. Turn it off and share the chat again.");
  const { chat, photos } = sharedCopy(
    title,
    messages,
    owner.attachments,
    (key) => owner.photos[key] ?? crypto.randomUUID(),
  );
  const digest = await digestOf(chat);
  if (digest === owner.digest) return;
  const next = { ...owner, digest, photos: idsOf(photos) };
  const body = await sealedForm(id, chatId, next, chat, photos, new Set(Object.values(owner.photos)), {});
  await apiJSON<null>(`/api/shares/${id}`, { method: "PUT", body });
}

export async function turnOffShare(id: string): Promise<void> {
  await apiJSON<null>(`/api/shares/${id}`, { method: "DELETE" });
}
