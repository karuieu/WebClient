import { onSessionCleared } from "@/lib/account/session";
import { API_URL, apiFetch, apiJSON, IS_PRODUCTION_BUILD, JSON_HEADERS } from "@/lib/core/api";
import { fromHex, toHex } from "@/lib/enclave/hex";
import { type Evidence, verifyEvidence } from "@/lib/enclave/karuiAttestation";
import type { SealedReply } from "@/lib/enclave/karuiChannel";
import { ACCEPTED_MEASUREMENTS, AMD_ROOTS, X25519_MEASUREMENTS } from "@/lib/enclave/karuiEnclaveTrust";

// The browser verifies the enclave's attestation before anything is sent, and encrypts every call to the
// attested key. Our server passes the calls on and signs which account is asking and what kind of call it
// allowed; it cannot read a call or its answer.
const NONCE_SIZE = 32;
// An ML-KEM-768 public key and an X25519 one.
const HYBRID_KEY_SIZE = 1184 + 32;
const VERIFIED_FOR_MS = 60 * 60 * 1000;
// The enclave ends a session after an hour or 4096 calls and says so with this.
const SESSION_EXPIRED = "session expired";
// The enclave's answer to a request it cannot open: it restarted and holds a new key.
const NOT_OPENED_STATUS = 400;

const ROUTES = {
  session: "session",
  relay: "channel",
  token: "channel",
  search: "search",
  fetch: "fetch",
  image: "image",
} as const;

type EnclaveMethod = keyof typeof ROUTES;

type Call = { method: EnclaveMethod; session?: string; params?: unknown };
type Result = { value?: unknown; error?: string };
// The measurement is null only for a development enclave, whose evidence nobody signed.
type Enclave = {
  key: Uint8Array<ArrayBuffer>;
  measurement: Uint8Array | null;
  checkedAt: Date;
  staleAfter: number;
  session: Promise<string> | null;
};

class EnclaveRestarted extends Error {}

export class EnclaveRefused extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly resetAt?: string,
  ) {
    super(message);
  }
}

let enclave: Enclave | null = null;
let verifying: Promise<Enclave> | null = null;

// A session belongs to the account that opened it.
onSessionCleared(() => {
  enclave = null;
  verifying = null;
});

async function revocationList(generation: string): Promise<Uint8Array<ArrayBuffer>> {
  const response = await apiFetch(`${API_URL}/api/enclave/revocations/${encodeURIComponent(generation)}`);
  if (!response.ok) throw new Error(`AMD's revocation list answered ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

async function verify(): Promise<Enclave> {
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_SIZE));
  const evidence = await apiJSON<Evidence>(`/api/enclave/attestation?channel=2&nonce=${toHex(nonce)}`);
  try {
    const verified = await verifyEvidence(evidence, {
      nonce,
      measurements: [...ACCEPTED_MEASUREMENTS, ...X25519_MEASUREMENTS].map(fromHex),
      roots: AMD_ROOTS,
      revocationList,
      now: new Date(),
      allowDev: !IS_PRODUCTION_BUILD,
    });
    const { publicKey, measurement } = verified;
    const isX25519Build = measurement !== null && X25519_MEASUREMENTS.includes(toHex(measurement));
    if (publicKey.length !== HYBRID_KEY_SIZE && !isX25519Build) {
      throw new Error("the enclave attested a key without ML-KEM-768");
    }
    return {
      key: publicKey,
      measurement,
      checkedAt: new Date(),
      staleAfter: Date.now() + VERIFIED_FOR_MS,
      session: null,
    };
  } catch (error) {
    console.warn("[karui] enclave attestation:", error);
    throw new Error("Karui's enclave didn't verify in your browser, so nothing was sent.");
  }
}

function verifiedEnclave(): Promise<Enclave> {
  if (enclave && enclave.staleAfter > Date.now()) return Promise.resolve(enclave);
  if (!verifying) {
    const run = verify()
      .then((fresh) => (enclave = fresh))
      .finally(() => {
        if (verifying === run) verifying = null;
      });
    verifying = run;
  }
  return verifying;
}

export interface KaruiEnclaveVerification {
  checkedAt: Date;
  measurement: string;
  keyFingerprint: string;
}

export async function karuiEnclaveVerification(): Promise<KaruiEnclaveVerification> {
  const { key, measurement, checkedAt } = await verifiedEnclave();
  if (!measurement) throw new Error("A development enclave has no attestation.");
  const fingerprint = new Uint8Array(await crypto.subtle.digest("SHA-256", key));
  return { checkedAt, measurement: toHex(measurement), keyFingerprint: toHex(fingerprint) };
}

async function send(target: Enclave, call: Call): Promise<Result> {
  const { openReply, seal } = await import("@/lib/enclave/karuiChannel");
  const { request, replyKey } = await seal(target.key, new TextEncoder().encode(JSON.stringify(call)));
  const response = await apiFetch(`${API_URL}/api/enclave/${ROUTES[call.method]}`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify(request),
  });
  if (response.status === NOT_OPENED_STATUS) throw new EnclaveRestarted();
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as {
      error?: string;
      code?: string;
      reset_at?: string;
    };
    throw new EnclaveRefused(
      data.error || "Karui's enclave isn't available.",
      response.status,
      data.code,
      data.reset_at,
    );
  }
  try {
    const answer = await openReply(replyKey, (await response.json()) as SealedReply);
    return JSON.parse(new TextDecoder().decode(answer)) as Result;
  } catch {
    // Only the enclave that holds the attested key can seal a reply to this request.
    throw new Error("The answer didn't come from Karui's enclave, so it was dropped.");
  }
}

async function openSession(target: Enclave): Promise<string> {
  const result = await send(target, { method: "session" });
  if (typeof result.value !== "string") {
    throw new Error(result.error || "Karui's enclave didn't open a session.");
  }
  return result.value;
}

function sessionOf(target: Enclave): Promise<string> {
  if (!target.session) {
    const opening = openSession(target);
    opening.catch(() => {
      if (target.session === opening) target.session = null;
    });
    target.session = opening;
  }
  return target.session;
}

async function attempt(method: EnclaveMethod, params: unknown): Promise<Result | "again"> {
  const target = await verifiedEnclave();
  try {
    const session = sessionOf(target);
    const result = await send(target, { method, session: await session, params });
    if (result.error !== SESSION_EXPIRED) return result;
    if (target.session === session) target.session = null;
  } catch (error) {
    if (!(error instanceof EnclaveRestarted)) throw error;
    // A new key needs a new attestation.
    if (enclave === target) enclave = null;
  }
  return "again";
}

export async function enclaveCall<T>(method: EnclaveMethod, params: unknown): Promise<T> {
  let result = await attempt(method, params);
  if (result === "again") result = await attempt(method, params);
  if (result === "again") throw new Error("Karui's enclave isn't available.");
  if (result.error) throw new Error(result.error);
  return result.value as T;
}
