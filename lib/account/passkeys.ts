import { currentAuthKey, getMe } from "@/lib/account/auth";
import {
  base64ToUint8Array,
  bytesToBase64,
  decryptBytes,
  encryptBytes,
  importAESKey,
  unwrapRawAESKey,
} from "@/lib/account/crypto";
import { clearSession, setSession } from "@/lib/account/session";
import { apiJSON } from "@/lib/core/api";

export type Passkey = {
  id: string;
  name: string;
  credential_id: string;
  created_at: string;
  last_used_at?: string;
};

type Bytes = Uint8Array<ArrayBuffer>;

// Where the secret that opens an envelope comes from: the PRF extension, or for password managers without it
// the user handle, random bytes kept inside the passkey. Neither is ever sent to the server.
const SOURCES = { prf: 1, handle: 2 } as const;
type Source = keyof typeof SOURCES;
type Secrets = Partial<Record<Source, Bytes>>;

const SECRET_SIZE = 32;
const encoder = new TextEncoder();
const PRF_INPUT = encoder.encode("karui/passkey/v1");

async function wrappingKey(secret: Bytes, source: Source): Promise<CryptoKey> {
  const base = await window.crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
  return window.crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: PRF_INPUT, info: encoder.encode(`wrap/${source}`) },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

const envelopeAad = (credentialId: Bytes) => `karui/passkey/v1|${bytesToBase64(credentialId)}`;

export async function sealForPasskey(rawKey: Bytes, secrets: Secrets, credentialId: Bytes): Promise<string> {
  const source: Source = secrets.prf ? "prf" : "handle";
  const secret = secrets[source];
  if (!secret) throw new Error("This passkey has no secret to lock your key with.");
  const sealed = await encryptBytes(await wrappingKey(secret, source), rawKey, envelopeAad(credentialId));
  return bytesToBase64(new Uint8Array([SOURCES[source], ...sealed]));
}

export async function openWithPasskey(envelope: string, secrets: Secrets, credentialId: Bytes): Promise<Bytes> {
  const bytes = base64ToUint8Array(envelope);
  const source = (Object.keys(SOURCES) as Source[]).find((name) => SOURCES[name] === bytes[0]);
  const secret = source && secrets[source];
  if (!source || !secret) {
    throw new Error("This browser couldn't unlock your chats with that passkey. Sign in with your password.");
  }
  return decryptBytes(await wrappingKey(secret, source), bytes.slice(1), envelopeAad(credentialId));
}

const fromBase64Url = (text: string) => base64ToUint8Array(text.replace(/-/g, "+").replace(/_/g, "/"));

// Some password managers answer with a plain array of numbers instead of a buffer.
function secretBytes(value: unknown): Bytes | undefined {
  let bytes: Bytes | undefined;
  if (value instanceof ArrayBuffer) bytes = new Uint8Array(value);
  else if (ArrayBuffer.isView(value)) {
    bytes = new Uint8Array(value.byteLength);
    bytes.set(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
  } else if (Array.isArray(value)) bytes = Uint8Array.from(value);
  return bytes?.length === SECRET_SIZE ? bytes : undefined;
}

function prfOutput(credential: PublicKeyCredential): Bytes | undefined {
  return secretBytes(credential.getClientExtensionResults().prf?.results?.first);
}

const PRF_EXTENSION: AuthenticationExtensionsClientInputs = { prf: { eval: { first: PRF_INPUT } } };

export function passkeysSupported(): boolean {
  return typeof window.PublicKeyCredential === "function";
}

function passkeyError(error: unknown, cancelled: string): string {
  if (error instanceof DOMException) {
    if (error.name === "InvalidStateError") return "That device or password manager already has a passkey for Karui.";
    if (error.name === "NotAllowedError" || error.name === "AbortError") return cancelled;
  }
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

// The server gets these fields and no others: the full answer would carry the secret along.
async function assertPasskey(options: PublicKeyCredentialRequestOptions) {
  const credential = (await navigator.credentials.get({
    publicKey: { ...options, extensions: PRF_EXTENSION },
  })) as PublicKeyCredential;
  const response = credential.response as AuthenticatorAssertionResponse;
  const id = new Uint8Array(credential.rawId);
  return {
    id,
    secrets: { prf: prfOutput(credential), handle: secretBytes(response.userHandle) } satisfies Secrets,
    proof: {
      credential_id: bytesToBase64(id),
      client_data_json: bytesToBase64(new Uint8Array(response.clientDataJSON)),
      authenticator_data: bytesToBase64(new Uint8Array(response.authenticatorData)),
      signature: bytesToBase64(new Uint8Array(response.signature)),
    },
  };
}

export async function loginWithPasskey(rememberMe: boolean): Promise<{ success: boolean; error?: string }> {
  if (!passkeysSupported()) return { success: false, error: "This browser doesn't support passkeys." };
  try {
    const options = await apiJSON<PublicKeyCredentialRequestOptionsJSON>("/api/auth/login/passkey/start", {
      method: "POST",
    });
    const { id, secrets, proof } = await assertPasskey({
      challenge: fromBase64Url(options.challenge),
      rpId: options.rpId,
      timeout: options.timeout,
      userVerification: "required",
    });
    const { envelope } = await apiJSON<{ envelope: string }>("/api/auth/login/passkey", {
      method: "POST",
      body: JSON.stringify({ ...proof, remember_me: rememberMe }),
    });
    try {
      await unlockSession(await openWithPasskey(envelope, secrets, id), rememberMe);
    } catch (error) {
      await clearSession();
      throw error;
    }
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: passkeyError(error, "No passkey was used. Try again, or sign in with your password."),
    };
  }
}

async function unlockSession(rawKey: Bytes, rememberMe: boolean): Promise<void> {
  try {
    const aesKey = await importAESKey(rawKey);
    const user = await getMe();
    if (!user) throw new Error("Couldn't load your account. Please try again.");
    await setSession(user, aesKey, rememberMe);
  } finally {
    rawKey.fill(0);
  }
}

export function getPasskeys(): Promise<Passkey[]> {
  return apiJSON<Passkey[]>("/api/auth/passkeys");
}

// The names shown in Settings, from https://github.com/passkeydeveloper/passkey-authenticator-aaguids.
const AUTHENTICATORS: Record<string, string> = {
  "d548826e79b4db40a3d811116f7e8349": "Bitwarden",
  "fbfc3007154e4ecc8c0b6e020557d7bd": "Apple Passwords",
  "ea9b8d664d011d213ce4b6b48cb575d4": "Google Password Manager",
  "08987058cadc4b81b6e130de50dcbe96": "Windows Hello",
  "9ddd1817af5a4672a2b93e3dd95000a9": "Windows Hello",
  "6028b017b1d44c02b4b3afcdafc96bb2": "Windows Hello",
  "bada5566a7aa401fbd9645619a55120d": "1Password",
  "50726f746f6e5061737350726f746f6e": "Proton Pass",
  "531126d6e717415c93203d9aa6981239": "Dashlane",
  "53414d53554e47000000000000000000": "Samsung Pass",
  "fdb141b25d84443e8a354698c205a502": "KeePassXC",
};

const AAGUID_START = 37;

function authenticatorName(created: PublicKeyCredential): string | undefined {
  const data = (created.response as AuthenticatorAttestationResponse).getAuthenticatorData?.();
  const aaguid = new Uint8Array(data ?? []).slice(AAGUID_START, AAGUID_START + 16);
  return AUTHENTICATORS[Array.from(aaguid, (byte) => byte.toString(16).padStart(2, "0")).join("")];
}

/**
 * Without PRF the secret stays readable inside the passkey, so `acceptWithoutPrf` asks the user first. A refusal
 * adds nothing and returns false. `code` is a code from the authenticator app or a backup code.
 */
export async function addPasskey(
  password: string,
  acceptWithoutPrf: (provider?: string) => Promise<boolean>,
  code?: string,
): Promise<boolean> {
  const { options, encrypted_aes_key } = await apiJSON<{
    options: PublicKeyCredentialCreationOptionsJSON;
    encrypted_aes_key: string;
  }>("/api/auth/passkeys/start", {
    method: "POST",
    body: JSON.stringify({
      auth_key: await currentAuthKey(password),
      ...(code && { code, method: /^\d{6}$/.test(code) ? "app" : "backup" }),
    }),
  });

  const handle = window.crypto.getRandomValues(new Uint8Array(SECRET_SIZE));
  let created: PublicKeyCredential;
  try {
    created = (await navigator.credentials.create({
      publicKey: {
        rp: options.rp,
        user: { ...options.user, id: handle },
        challenge: fromBase64Url(options.challenge),
        pubKeyCredParams: options.pubKeyCredParams,
        timeout: options.timeout,
        excludeCredentials: options.excludeCredentials?.map(({ id }) => ({ type: "public-key", id: fromBase64Url(id) })),
        authenticatorSelection: options.authenticatorSelection,
        extensions: PRF_EXTENSION,
      },
    })) as PublicKeyCredential;
  } catch (error) {
    throw new Error(passkeyError(error, "No passkey was added."));
  }

  const response = created.response as AuthenticatorAttestationResponse;
  const id = new Uint8Array(created.rawId);
  try {
    const secrets = await newPasskeySecrets(created, handle);
    const provider = authenticatorName(created);
    if (!secrets.prf && !(await acceptWithoutPrf(provider))) {
      await forgetPasskey(id);
      return false;
    }
    const rawKey = await unwrapRawAESKey(password, encrypted_aes_key);
    let envelope: string;
    try {
      envelope = await sealForPasskey(rawKey, secrets, id);
    } finally {
      rawKey.fill(0);
    }
    await apiJSON<void>("/api/auth/passkeys", {
      method: "POST",
      body: JSON.stringify({
        name: provider ?? "Passkey",
        envelope,
        credential_id: bytesToBase64(id),
        client_data_json: bytesToBase64(new Uint8Array(response.clientDataJSON)),
        attestation_object: bytesToBase64(new Uint8Array(response.attestationObject)),
      }),
    });
    return true;
  } catch (error) {
    await forgetPasskey(id);
    throw new Error(passkeyError(error, "No passkey was added."));
  }
}

async function newPasskeySecrets(created: PublicKeyCredential, handle: Bytes): Promise<Secrets> {
  const atOnce = prfOutput(created);
  if (atOnce) return { prf: atOnce };
  if (created.getClientExtensionResults().prf?.enabled) {
    // Many authenticators give the output only when signing, so ask once more. Nothing checks this signature.
    const { secrets } = await assertPasskey({
      challenge: window.crypto.getRandomValues(new Uint8Array(32)),
      allowCredentials: [{ type: "public-key", id: created.rawId }],
      userVerification: "required",
    });
    if (secrets.prf) return { prf: secrets.prf };
  }
  // A security key may show its user handle without a PIN, so there only PRF will do.
  const transports = (created.response as AuthenticatorAttestationResponse).getTransports?.() ?? [];
  if (created.authenticatorAttachment !== "platform" && !transports.includes("internal")) {
    throw new Error(
      "This security key can't unlock your chats in this browser. " +
        "Use a passkey on your phone, computer or in a password manager.",
    );
  }
  return { handle };
}

export async function removePasskey(passkey: Passkey): Promise<void> {
  await apiJSON<void>(`/api/auth/passkeys/${passkey.id}`, { method: "DELETE" });
  await forgetPasskey(base64ToUint8Array(passkey.credential_id));
}

type SignalsPasskeys = {
  signalUnknownCredential?: (options: { rpId: string; credentialId: string }) => Promise<void>;
};

// Asks the password manager to drop a passkey Karui doesn't know. Not every browser can.
async function forgetPasskey(id: Bytes): Promise<void> {
  const browser = window.PublicKeyCredential as SignalsPasskeys | undefined;
  const credentialId = bytesToBase64(id).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  await browser?.signalUnknownCredential?.({ rpId: window.location.hostname, credentialId }).catch(() => {});
}
