import {
  base64ToUint8Array,
  bytesToBase64,
  decryptBytes,
  encryptBytes,
  photoAad,
} from "@/lib/account/crypto";
import { onSessionCleared, requireAesKey } from "@/lib/account/session";
import { API_URL, apiFetch, type apiJSON } from "@/lib/core/api";
import { HttpError, statusOf } from "@/lib/core/errors";
import type { StoredPhoto } from "@/lib/messages/vision";

// A photo becomes a data: URL, for the screen and for the model, and lives only in memory. Blob URLs would
// need freeing, and the browser may move large blobs to disk.

const MAX_CHARACTERS = 30_000_000;
const LOAD_TIMEOUT_MS = 120_000;

const opened = new Map<string, { chatId: string; data: string }>();
const opening = new Map<string, Promise<string>>();
let generation = 0;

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
  remember: () => void;
};

export async function sealPhoto(
  key: CryptoKey,
  chatId: string,
  messageId: string,
  photoId: string,
  data: string,
): Promise<SealedPhoto> {
  const startedIn = generation;
  const bytes = base64ToUint8Array(data.slice(data.indexOf(",") + 1));
  const sealed = await encryptBytes(key, bytes, photoAad(chatId, messageId, photoId));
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
    const url = `${API_URL}/api/chats/${chatId}/messages/${messageId}/photos/${photo.id}`;
    const response = await apiFetch(url, { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) });
    if (!response.ok) throw new HttpError(`HTTP error ${response.status}`, response.status);
    sealed = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    const message = statusOf(error) === 404
      ? `The photo “${photo.name}” is missing on the server.`
      : `Couldn't load the photo “${photo.name}”. Check your connection and try again.`;
    throw new Error(message, { cause: error });
  }
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = await decryptBytes(key, sealed, photoAad(chatId, messageId, photo.id));
  } catch (error) {
    throw new Error(`The photo “${photo.name}” can't be decrypted.`, { cause: error });
  }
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

export type PhotoPlace = { chatId: string; messageId: string; id: string };

// The most the server reads in one request.
const PHOTOS_PER_READ = 100;

/** The bytes of many photos, one answer of the server at a time. A photo that is gone or doesn't open is left out. */
export async function* photoPages(
  photos: PhotoPlace[],
  request: typeof apiJSON,
): AsyncGenerator<Map<string, Uint8Array<ArrayBuffer>>> {
  const key = await requireAesKey();
  const places = new Map(photos.map((photo) => [photo.id, photo]));
  let pending = [...places.keys()];
  while (pending.length) {
    const asked = pending.slice(0, PHOTOS_PER_READ);
    const { photos: sealed } = await request<{ photos: { id: string; encrypted_data: string }[] }>(
      "/api/chats/photos/read",
      { method: "POST", body: JSON.stringify({ photo_ids: asked }) },
    );
    const opened = await Promise.all(sealed.map(async ({ id, encrypted_data }) => {
      const place = places.get(id);
      if (!place) return [];
      const aad = photoAad(place.chatId, place.messageId, id);
      return decryptBytes(key, base64ToUint8Array(encrypted_data), aad).then((bytes) => [[id, bytes] as const], () => []);
    }));
    yield new Map(opened.flat());
    const answered = new Set(sealed.map(({ id }) => id));
    pending = [
      ...(sealed.length ? asked.filter((id) => !answered.has(id)) : []),
      ...pending.slice(PHOTOS_PER_READ),
    ];
  }
}
