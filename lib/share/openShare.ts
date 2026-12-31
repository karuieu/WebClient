import { bytesToBase64, decryptBytes, importAESKey } from "@/lib/account/crypto";
import { API_URL, apiFetch, JSON_HEADERS } from "@/lib/core/api";
import { HttpError, statusOf } from "@/lib/core/errors";
import type { StoredPhoto } from "@/lib/messages/vision";
import { readSharedChat, type SharedChat } from "@/lib/share/sharedChat";
import { sharedChatAad, sharedPhotoAad, shareKeyBytes } from "@/lib/share/shareLink";

export const REPORT_REASONS = ["scam", "malware", "illegal", "personal", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export type OpenedShare = { chat: SharedChat; openPhoto: (photo: StoredPhoto) => Promise<string> };

/** Wrong, expired, turned off or never there: a reader isn't told which. */
export class ShareUnavailableError extends Error {}

const DOWNLOAD_TIMEOUT_MS = 120_000;

// Without cookies, so a reader who has an account is as anonymous here as one who doesn't.
async function download(path: string): Promise<Uint8Array<ArrayBuffer>> {
  const response = await apiFetch(`${API_URL}/api/shared/${path}`, {
    credentials: "omit",
    cache: "no-store",
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });
  if (!response.ok) throw new HttpError(`HTTP error ${response.status}`, response.status);
  return new Uint8Array(await response.arrayBuffer());
}

async function unseal(
  shareId: string,
  linkKey: string,
  sealed: Uint8Array<ArrayBuffer>,
): Promise<{ key: CryptoKey; chat: SharedChat }> {
  const key = await importAESKey(shareKeyBytes(linkKey));
  const json = await decryptBytes(key, sealed, sharedChatAad(shareId));
  return { key, chat: readSharedChat(new TextDecoder().decode(json)) };
}

export async function openShare(shareId: string, linkKey: string): Promise<OpenedShare> {
  const sealed = await download(shareId).catch((error: unknown) => {
    throw statusOf(error) === 404 ? new ShareUnavailableError() : error;
  });
  const { key, chat } = await unseal(shareId, linkKey, sealed).catch(() => {
    throw new ShareUnavailableError();
  });
  return {
    chat,
    openPhoto: async ({ id, mime }) => {
      const sealed = await download(`${shareId}/photos/${encodeURIComponent(id)}`);
      return `data:${mime};base64,${bytesToBase64(await decryptBytes(key, sealed, sharedPhotoAad(shareId, id)))}`;
    },
  };
}

export async function reportShare(shareId: string, reason: ReportReason): Promise<void> {
  const response = await apiFetch(`${API_URL}/api/shared/${shareId}/report`, {
    method: "POST",
    credentials: "omit",
    headers: JSON_HEADERS,
    body: JSON.stringify({ reason }),
  });
  if (!response.ok) throw new HttpError(`HTTP error ${response.status}`, response.status);
}
