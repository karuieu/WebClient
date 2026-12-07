// Keeps HTTP helpers independent of chat to avoid a circular dependency.

import { ensureAesKey } from "@/lib/account/session";
import { decryptField, encryptField, fieldAad } from "@/lib/account/crypto";
import { apiJSON } from "@/lib/core/api";

export const CUSTOM_INSTRUCTIONS_MAX_CHARS = 2000;

async function requireAesKey(): Promise<CryptoKey> {
  const key = await ensureAesKey();
  if (!key) throw new Error("Encryption key unavailable — please sign in again.");
  return key;
}

export interface UserCustomInstructions {
  content: string;
  updatedAt: string | null;
  exists: boolean;
}

interface RawCustomInstructions {
  encrypted_content: string;
  updated_at: string | null;
  exists: boolean;
}

interface RawSavedCustomInstructions {
  encrypted_content: string;
  updated_at: string;
}

/** Throws when the document can't be loaded or decrypted, so an editor never mistakes it for an empty one and saves over it. */
export async function getCustomInstructionsDoc(): Promise<UserCustomInstructions> {
  const key = await requireAesKey();
  const raw = await apiJSON<RawCustomInstructions>("/api/custom-instructions", { method: "GET" });
  if (!raw.exists || !raw.encrypted_content) {
    return { content: "", updatedAt: raw.updated_at, exists: raw.exists };
  }
  const content = await decryptField(key, raw.encrypted_content, fieldAad("custom-instructions")).catch(() => {
    throw new Error("Your instructions can't be decrypted on this device.");
  });
  return { content, updatedAt: raw.updated_at, exists: true };
}

// expectedUpdatedAt is the loaded version, passed back verbatim (a Date would drop microseconds); a newer stored version is refused with 409.
export async function saveCustomInstructions(content: string, expectedUpdatedAt: string | null): Promise<UserCustomInstructions> {
  const key = await requireAesKey();
  const trimmed = content.trim().slice(0, CUSTOM_INSTRUCTIONS_MAX_CHARS);
  const encrypted_content = trimmed ? await encryptField(key, trimmed, fieldAad("custom-instructions")) : "";
  const raw = await apiJSON<RawSavedCustomInstructions>("/api/custom-instructions", {
    method: "PUT",
    body: JSON.stringify({ encrypted_content, expected_updated_at: expectedUpdatedAt }),
  });
  return { content: trimmed, updatedAt: raw.updated_at, exists: true };
}

export async function getCustomInstructionsContext(): Promise<string> {
  try {
    const doc = await getCustomInstructionsDoc();
    return doc.content.trim();
  } catch {
    return "";
  }
}
