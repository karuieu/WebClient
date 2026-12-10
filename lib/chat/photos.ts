// A message's photos, kept apart from it: each is its own ciphertext, and the message's lists them (lib/messages/vision.ts).
// A photo becomes a data: URL, for the screen and for the model, and lives only in memory. Blob URLs would need freeing,
// and the browser may move large blobs to disk.

import { base64ToUint8Array, bytesToBase64, decryptBytes, encryptBytes, photoAad } from "@/lib/account/crypto";
import { onSessionCleared, requireAesKey } from "@/lib/account/session";
import { API_URL, apiFetch } from "@/lib/core/api";
import { HttpError, statusOf } from "@/lib/core/errors";
import type { StoredPhoto } from "@/lib/messages/vision";

const MAX_CHARACTERS = 30_000_000;
// A photo has up to 4.5 MB, which takes over a minute on a slow mobile connection.
const LOAD_TIMEOUT_MS = 120_000;

const opened = new Map<string, { chatId: string; data: string }>();
const opening = new Map<string, Promise<string>>();
// Bumped when photos are forgotten, so one still on its way can't come back.
let generation = 0;

/** Without `chatId`, those of every chat. */
export function forgetPhotos(chatId?: string): void {
  generation++;
  opening.clear();
  for (const [id, photo] of opened) if (chatId === undefined || photo.chatId === chatId) opened.delete(id);
}

onSessionCleared(() => forgetPhotos());

function rememberPhoto(chatId: string, id: string, data: string): void {
  opened.delete(id);
  opened.set(id, { chatId, data });
  let total = [...opened.values()].reduce((sum, photo) => sum + photo.data.length, 0);
  for (const [oldest, photo] of opened) {
    if (total <= MAX_CHARACTERS) break;
    opened.delete(oldest);
    total -= photo.data.length;
  }
}

export function openedPhoto(id: string): string | undefined {
  const photo = opened.get(id);
  if (photo) {
    opened.delete(id);
    opened.set(id, photo);
  }
  return photo?.data;
}

export type SealedPhoto = {
  id: string;
  sealed: Uint8Array<ArrayBuffer>;
  /** Once it is saved: the photo stays in memory, so the screen doesn't load what was just sent. */
  remember: () => void;
};

export async function sealPhoto(key: CryptoKey, chatId: string, messageId: string, photoId: string, data: string): Promise<SealedPhoto> {
  const startedIn = generation;
  const sealed = await encryptBytes(key, base64ToUint8Array(data.slice(data.indexOf(",") + 1)), photoAad(chatId, messageId, photoId));
  return {
    id: photoId,
    sealed,
    remember: () => {
      if (startedIn === generation) rememberPhoto(chatId, photoId, data);
    },
  };
}

async function loadPhoto(chatId: string, messageId: string, photo: StoredPhoto): Promise<string> {
  const key = await requireAesKey();
  let sealed: Uint8Array<ArrayBuffer>;
  try {
    const response = await apiFetch(`${API_URL}/api/chats/${chatId}/messages/${messageId}/photos/${photo.id}`, { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) });
    if (!response.ok) throw new HttpError(`HTTP error ${response.status}`, response.status);
    sealed = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    throw new Error(
      statusOf(error) === 404 ? `The photo “${photo.name}” is missing on the server.` : `Couldn't load the photo “${photo.name}”. Check your connection and try again.`,
      { cause: error },
    );
  }
  const bytes = await decryptBytes(key, sealed, photoAad(chatId, messageId, photo.id)).catch((error: unknown) => {
    throw new Error(`The photo “${photo.name}” can't be decrypted.`, { cause: error });
  });
  return `data:${photo.mime};base64,${bytesToBase64(bytes)}`;
}

export function openPhoto(chatId: string, messageId: string, photo: StoredPhoto): Promise<string> {
  const known = openedPhoto(photo.id);
  if (known) return Promise.resolve(known);
  const running = opening.get(photo.id);
  if (running) return running;
  const startedIn = generation;
  const load = loadPhoto(chatId, messageId, photo)
    .then((data) => {
      if (startedIn === generation) rememberPhoto(chatId, photo.id, data);
      return data;
    })
    .finally(() => {
      if (opening.get(photo.id) === load) opening.delete(photo.id);
    });
  opening.set(photo.id, load);
  return load;
}
