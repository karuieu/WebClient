import { fromHex, toHex } from "@/lib/enclave/hex";

// Phala's E2EE v2.1, X25519 suite:
// https://github.com/Dstack-TEE/private-ai-gateway/blob/main/spec/e2ee-v2.md#10-version-21. A secret made for
// each request is sealed to the gateway's key with a hash of the body; without it nobody on the way can read
// the answer, change the request or write an answer of their own.

export const PHALA_E2EE_ALGO = "x25519-aes-256-gcm-hkdf-sha256-v2.1";

const FIELD_INFO = "aci.e2ee.v2.1.x25519";
const REQUEST_KEY_INFO = "aci.e2ee.v2.1.x25519.request-key";
const MAC_INFO = "aci.e2ee.v2.1.response-mac";
const NO_SALT = new Uint8Array(0);
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

const randomBytes = (length: number): Uint8Array<ArrayBuffer> =>
  crypto.getRandomValues(new Uint8Array(length));

export function concatBytes(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

// RFC 8785. Members are written out one by one, because an object rebuilt in sorted order still lists
// integer-like names first.
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const members = Object.entries(value)
    .filter(([, member]) => member !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return `{${members.map(([name, member]) => `${JSON.stringify(name)}:${canonicalJson(member)}`).join(",")}}`;
}

const canonicalBytes = (value: unknown): Uint8Array<ArrayBuffer> => encoder.encode(canonicalJson(value));

const newKeyPair = (): Promise<CryptoKeyPair> =>
  crypto.subtle.generateKey({ name: "X25519" }, false, ["deriveBits"]) as Promise<CryptoKeyPair>;

const importPublicKey = (raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> =>
  crypto.subtle.importKey("raw", raw, { name: "X25519" }, true, []);

const exportPublicKey = async (key: CryptoKey): Promise<Uint8Array> =>
  new Uint8Array(await crypto.subtle.exportKey("raw", key));

async function hkdf(
  secret: BufferSource,
  salt: Uint8Array<ArrayBuffer>,
  info: string,
  key: AesKeyGenParams | HmacKeyGenParams,
  usage: KeyUsage,
): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: salt, info: encoder.encode(info) },
    material,
    key,
    false,
    [usage],
  );
}

// deriveBits fails on a low-order public key, whose shared secret everyone knows.
async function sharedKey(
  own: CryptoKey,
  other: CryptoKey,
  salt: Uint8Array<ArrayBuffer>,
  info: string,
  usage: "encrypt" | "decrypt",
): Promise<CryptoKey> {
  const shared = await crypto.subtle.deriveBits({ name: "X25519", public: other }, own, 256);
  return hkdf(shared, salt, info, { name: "AES-GCM", length: 256 }, usage);
}

async function seal(
  recipient: CryptoKey,
  plaintext: Uint8Array<ArrayBuffer>,
  aad: Uint8Array<ArrayBuffer>,
  salt: Uint8Array<ArrayBuffer>,
  info: string,
): Promise<string> {
  const ephemeral = await newKeyPair();
  const key = await sharedKey(ephemeral.privateKey, recipient, salt, info, "encrypt");
  const iv = randomBytes(IV_BYTES);
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv, additionalData: aad },
    key,
    plaintext,
  );
  return toHex(concatBytes([await exportPublicKey(ephemeral.publicKey), iv, new Uint8Array(sealed)]));
}

async function openSealed(
  recipient: CryptoKey,
  hex: string,
  aad: Uint8Array<ArrayBuffer>,
  salt: Uint8Array<ArrayBuffer>,
): Promise<string> {
  const wire = fromHex(hex);
  if (wire.length < KEY_BYTES + IV_BYTES + TAG_BYTES) throw new Error("Ciphertext too short");
  const key = await sharedKey(
    recipient,
    await importPublicKey(wire.subarray(0, KEY_BYTES)),
    salt,
    FIELD_INFO,
    "decrypt",
  );
  const iv = wire.subarray(KEY_BYTES, KEY_BYTES + IV_BYTES);
  const opened = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv, additionalData: aad },
    key,
    wire.subarray(KEY_BYTES + IV_BYTES),
  );
  return decoder.decode(opened);
}

export interface PhalaToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface PhalaMessage {
  role: string;
  content: unknown;
  tool_calls?: PhalaToolCall[];
  tool_call_id?: string;
  reasoning_content?: string;
}

interface PhalaRequest {
  model: string;
  messages: PhalaMessage[];
  [parameter: string]: unknown;
}

export interface SealedExchange {
  headers: Record<string, string>;
  body: string;
  readObject: <T extends { id?: string }>(text: string) => Promise<T | null>;
  openField: (id: string | undefined, field: string, value: string) => Promise<string | null>;
}

// A call's name and id stay readable (spec §10.8); its arguments are sealed as the string itself, under the
// call's position. The gateway opens reasoning_content the same way (measured 2026-12-11; the spec does not
// list the field).
async function sealMessage(
  message: PhalaMessage,
  index: number,
  sealField: (plaintext: string, field: string) => Promise<string>,
): Promise<Record<string, unknown>> {
  const { role, content, tool_calls, tool_call_id, reasoning_content } = message;
  const sealed: Record<string, unknown> = {
    role,
    content: await sealField(JSON.stringify(content), `messages.${index}.content`),
  };
  if (reasoning_content !== undefined) {
    sealed.reasoning_content = await sealField(reasoning_content, `messages.${index}.reasoning_content`);
  }
  if (tool_calls) {
    sealed.tool_calls = await Promise.all(
      tool_calls.map(async (call, callIndex) => ({
        ...call,
        function: {
          ...call.function,
          arguments: await sealField(
            call.function.arguments,
            `messages.${index}.tool_calls.${callIndex}.function.arguments`,
          ),
        },
      })),
    );
  }
  if (tool_call_id !== undefined) sealed.tool_call_id = tool_call_id;
  return sealed;
}

/** The body must go out unchanged: its hash is sealed in the headers. */
export async function sealExchange(gatewayKey: string, request: PhalaRequest): Promise<SealedExchange> {
  const { model } = request;
  const gateway = await importPublicKey(fromHex(gatewayKey));
  const client = await newKeyPair();
  const clientKey = toHex(await exportPublicKey(client.publicKey));
  const secret = randomBytes(KEY_BYTES);
  const nonce = toHex(randomBytes(32));
  const ts = Math.floor(Date.now() / 1000);
  const aad = (purpose: string, bound: Record<string, string>): Uint8Array<ArrayBuffer> =>
    canonicalBytes({
      purpose: `aci.e2ee.${purpose}.v2.1`,
      algo: PHALA_E2EE_ALGO,
      model,
      nonce,
      ts,
      ...bound,
    });

  const sealField = (plaintext: string, field: string): Promise<string> =>
    seal(gateway, encoder.encode(plaintext), aad("request", { field }), secret, FIELD_INFO);
  const messages = await Promise.all(
    request.messages.map((message, index) => sealMessage(message, index, sealField)),
  );
  const body = { ...request, messages };
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", canonicalBytes(body)));
  const requestKey = await seal(
    gateway,
    concatBytes([secret, digest]),
    aad("request-key", { client_pub_key: clientKey }),
    NO_SALT,
    REQUEST_KEY_INFO,
  );
  const macKey = await hkdf(
    secret,
    NO_SALT,
    MAC_INFO,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    "verify",
  );

  let answerId: { value: unknown } | null = null;
  return {
    headers: {
      "X-E2EE-Version": "2.1",
      "X-Client-Pub-Key": clientKey,
      "X-Model-Pub-Key": gatewayKey,
      "X-E2EE-Nonce": nonce,
      "X-E2EE-Timestamp": String(ts),
      "X-E2EE-Request-Key": requestKey,
    },
    body: JSON.stringify(body),
    readObject: async <T extends { id?: string }>(text: string): Promise<T | null> => {
      try {
        const { e2ee_mac: mac, ...object } = JSON.parse(text) as Record<string, unknown>;
        if (!(await crypto.subtle.verify("HMAC", macKey, fromHex(String(mac)), canonicalBytes(object)))) {
          return null;
        }
        answerId ??= { value: object.id };
        return answerId.value === object.id ? (object as T) : null;
      } catch {
        return null;
      }
    },
    openField: (id, field, value) => {
      const fieldAad = aad("response", { id: id ?? "", field });
      return openSealed(client.privateKey, value, fieldAad, secret).catch(() => null);
    },
  };
}
