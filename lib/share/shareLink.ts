import { base64ToUint8Array, bytesToBase64, fieldAad } from "@/lib/account/crypto";
import { IS_PRODUCTION_BUILD } from "@/lib/core/api";

export const SHARE_ORIGIN = new URL(
  process.env.NEXT_PUBLIC_SHARE_ORIGIN ||
    (IS_PRODUCTION_BUILD ? "https://share.karui.eu" : "http://share.localhost:3000"),
).origin;

const KEY = /^[A-Za-z0-9_-]{43}$/;

export function newShareKey(): string {
  return bytesToBase64(crypto.getRandomValues(new Uint8Array(32)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
}

export function shareKeyBytes(key: string): Uint8Array<ArrayBuffer> {
  if (!KEY.test(key)) throw new Error("This link is incomplete.");
  return base64ToUint8Array(key.replace(/-/g, "+").replace(/_/g, "/"));
}

// The key stays after the #, the part of an address a browser never sends.
export function shareLink(shareId: string, key: string): string {
  return `${SHARE_ORIGIN}/${shareId}#${key}`;
}

export function sharedChatAad(shareId: string): string {
  return fieldAad("shared-chat", shareId);
}

export function sharedPhotoAad(shareId: string, photoId: string): string {
  return fieldAad("shared-photo", shareId, photoId);
}
