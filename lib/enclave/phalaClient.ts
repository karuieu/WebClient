import type { AttestationReport } from "@phala/aci-verifier";
import { onSessionCleared } from "@/lib/account/session";
import { API_URL, apiFetch, assertProxiedAPIURL } from "@/lib/core/api";
import { createLoopGuard, DRAIN_LIMIT_MS } from "@/lib/messages/repetition";
import {
  HttpError,
  statusOf,
  StoppedError,
  throwIfStopped,
  UnverifiedAnswerError,
} from "@/lib/core/errors";
import {
  REASONING_CLOSE,
  REASONING_OPEN,
  REPETITION_NOTICE,
  STOPPED_NOTICE,
  stripReasoning,
} from "@/lib/messages/blocks";
import { fromHex, toHex } from "@/lib/enclave/hex";
import {
  type JsonTool,
  parseToolResponse,
  type ToolResponse,
  withToolInstructions,
} from "@/lib/enclave/jsonTools";
import { confirmUnreviewedGateway } from "@/lib/enclave/gatewayConsent";
import type { PhalaMessage, PhalaToolCall, SealedRequest } from "@/lib/enclave/phalaE2ee";
import { type GatewayRelease, gatewayRelease } from "@/lib/enclave/phalaGateway";
import { enclaveMeasurement, isPhalaGateway } from "@/lib/enclave/phalaIdentity";
import { forgetRoute, modelRoute } from "@/lib/enclave/phalaSessions";
import { type TinfoilRouter, verifiedTinfoilRouter } from "@/lib/enclave/tinfoilVerifier";

const STREAM_END = "[DONE]";

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

interface GatewayKey {
  encryptionKey: string;
  // The key is over a kilobyte long, so people compare its SHA-256.
  keyFingerprint: string;
  measurement: string;
  release: GatewayRelease;
  checkedAt: Date;
}

const newCacheSalt = (): string => toHex(crypto.getRandomValues(new Uint8Array(16)));

let gatewayKey: (GatewayKey & { staleAfter: number }) | null = null;
let pendingGatewayKey: Promise<GatewayKey> | null = null;
// Phala sees every user of Karui as one customer. The salt gives each session a prompt cache of its own, so nobody
// can tell from a cache hit what another user sent.
let cacheSalt = newCacheSalt();

onSessionCleared(() => {
  gatewayKey = null;
  pendingGatewayKey = null;
  cacheSalt = newCacheSalt();
});

export function isPhalaVerified(): boolean {
  return gatewayKey !== null && gatewayKey.staleAfter > nowSeconds();
}

const verifiedListeners = new Set<() => void>();

export function onPhalaVerified(listener: () => void): () => void {
  verifiedListeners.add(listener);
  return () => verifiedListeners.delete(listener);
}

interface ReportExtras {
  attestation?: {
    freshness?: { stale_after?: number };
    evidence?: { quote?: unknown; app_compose?: string; event_log?: unknown };
  };
}

const UNVERIFIED = "Phala's attestation didn't verify in your browser, so nothing was sent.";

// Checks the verifier cannot skip. The library doesn't check who runs the gateway, so isPhalaGateway does.
// The TLS pin (id-6) is out of a browser's reach; encrypting to the verified key stands in for it.
const REQUIRED_CHECKS = ["id-1", "id-2", "id-3", "id-4"];

// Intel's quote collateral comes through /api/pccs, the only host the CSP allows. Intel signs it, so the
// relay cannot forge it.
async function verifyGateway(report: AttestationReport & ReportExtras, nonce: string): Promise<GatewayKey> {
  const [{ reportTranscript }, { PHALA_E2EE_ALGO }] = await Promise.all([
    import("@phala/aci-verifier"),
    import("@/lib/enclave/phalaE2ee"),
  ]);
  const transcript = await reportTranscript(report, nonce, {
    pccsUrl: `${API_URL}/api/pccs`,
    online: true,
  });
  for (const id of REQUIRED_CHECKS) {
    const line = transcript.lines.find((l) => l.id === id);
    if (line?.status !== "pass") {
      console.warn("[karui] Phala attestation:", line ?? id);
      throw new Error(UNVERIFIED);
    }
  }
  const { ok, keyset } = transcript.verification;
  if (!ok || !keyset) throw new Error(UNVERIFIED);
  const evidence = report.attestation?.evidence;
  if (!evidence || !(await isPhalaGateway(evidence))) {
    console.warn("[karui] Phala attestation: not Phala's gateway on a reviewed system");
    throw new Error(UNVERIFIED);
  }
  // Only the keyset is attested, so only it can say which encryption the gateway speaks; there is no older
  // one to fall back to.
  const encryptionKey = keyset.e2ee_public_keys.find((k) => k.algo === PHALA_E2EE_ALGO)?.public_key;
  if (!encryptionKey) throw new Error("Phala no longer offers the encryption Karui uses");
  return {
    encryptionKey,
    keyFingerprint: toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", fromHex(encryptionKey)))),
    measurement: enclaveMeasurement(String(evidence.quote)),
    release: await gatewayRelease(evidence.app_compose),
    checkedAt: new Date(),
  };
}

function getGatewayKey(): Promise<GatewayKey> {
  if (gatewayKey && gatewayKey.staleAfter > nowSeconds()) return Promise.resolve(gatewayKey);
  if (!pendingGatewayKey) {
    const pending = fetchGatewayKey().finally(() => {
      if (pendingGatewayKey === pending) pendingGatewayKey = null;
    });
    pendingGatewayKey = pending;
  }
  return pendingGatewayKey;
}

export function prewarmPhala(model: string): void {
  getGatewayKey().catch(() => {});
  modelRoute(model).catch(() => {});
}

async function fetchGatewayKey(): Promise<GatewayKey> {
  const now = nowSeconds();
  // Over plain http anyone on the way could swap the key for their own.
  assertProxiedAPIURL("attestation Phala");
  const nonce = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const response = await apiFetch(`${API_URL}/api/phala/attestation?nonce=${nonce}`);
  if (!response.ok) throw new Error("Could not fetch Phala's encryption key (attestation)");
  const report = (await response.json()) as AttestationReport & ReportExtras;
  const verified = await verifyGateway(report, nonce);

  const staleAfter = Math.min(report.attestation?.freshness?.stale_after ?? now + 3600, now + 3600);
  gatewayKey = { ...verified, staleAfter };
  verifiedListeners.forEach((listener) => listener());
  return gatewayKey;
}

export interface PhalaVerification {
  checkedAt: Date;
  measurement: string;
  keyFingerprint: string;
  release: GatewayRelease;
  router: TinfoilRouter | null;
}

export async function phalaVerification(model: string): Promise<PhalaVerification> {
  const [gateway, route] = await Promise.all([getGatewayKey(), modelRoute(model)]);
  return {
    checkedAt: gateway.checkedAt,
    measurement: gateway.measurement,
    keyFingerprint: gateway.keyFingerprint,
    release: gateway.release,
    router: route.tinfoil ? verifiedTinfoilRouter() : null,
  };
}

// The relay's code for a request the gateway couldn't open, because its key changed after it was attested.
const KEY_CHANGED = "ohttp_key";

async function postToRelay(
  model: string,
  sealed: SealedRequest,
  signal?: AbortSignal,
): Promise<ReadableStream<Uint8Array>> {
  const response = await fetch(`${API_URL}/api/phala/ohttp`, {
    method: "POST",
    headers: { "Content-Type": "message/ohttp-chunked-req", "E2EE-Model": model },
    body: sealed,
    signal,
  });
  if (!response.ok) {
    const refusal = (await response.json().catch(() => ({}))) as {
      error?: string;
      code?: string;
      reset_at?: string;
    };
    const message = refusal.error || `HTTP error ${response.status}`;
    throw new HttpError(message, response.status, { code: refusal.code, resetAt: refusal.reset_at });
  }
  if (!response.body || !response.headers.get("Content-Type")?.startsWith("text/event-stream")) {
    throw new Error("Phala answered without end-to-end encryption, so Karui refused the answer.");
  }
  return response.body;
}

// The gateway's own words about a failure name its hosts and hashes, so those get ours.
async function gatewayError(answer: Response): Promise<HttpError> {
  const refusal = (await answer.json().catch(() => ({}))) as { error?: { message?: string } };
  if (answer.status === 412) return new HttpError("The verified host changed. Try again.", 412);
  if (answer.status === 503) {
    return new HttpError("No verified host is running this model right now. Try again in a moment.", 503);
  }
  if (answer.status >= 500) return new HttpError("provider unavailable", 502);
  return new HttpError(refusal.error?.message || `HTTP error ${answer.status}`, answer.status);
}

// Turns can carry members of our own, which are nobody else's business.
function wireMessage(turn: PhalaMessage): PhalaMessage {
  const { role, content, reasoning_content, tool_calls, tool_call_id } = turn;
  return { role, content, reasoning_content, tool_calls, tool_call_id };
}

async function askModel(
  model: string,
  turns: PhalaMessage[],
  params: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Response> {
  const { exchangeSealed } = await import("@/lib/enclave/phalaE2ee");
  for (let repinned = false; ; repinned = true) {
    const [gateway, { sessionIds }] = await Promise.all([getGatewayKey(), modelRoute(model)]);
    if (!gateway.release.reviewed) await confirmUnreviewedGateway(gateway.release.composeHash);
    const request = {
      ...params,
      model,
      messages: turns.map(wireMessage),
      // aci_verified: only an upstream the gateway attested may get the prompt; without it a model can be
      // routed to a host that sees plaintext. The gateway answers 412 rather than leave the pinned hosts.
      provider: { aci_verified: true, aci_session_ids: sessionIds },
      cache_salt: cacheSalt,
    };
    try {
      const answer = await exchangeSealed(gateway.encryptionKey, request, (sealed) =>
        postToRelay(model, sealed, signal),
      );
      if (answer.ok) return answer;
      const failure = await gatewayError(answer);
      if (answer.status !== 412 || repinned) throw failure;
    } catch (error) {
      throwIfStopped(signal);
      const status = statusOf(error) ?? 0;
      if (status === 412 || status >= 500) forgetRoute(model);
      if (error instanceof HttpError && error.code === KEY_CHANGED) gatewayKey = null;
      throw error;
    }
    // Phala re-verifies a host before its old session expires, so a pin can go stale between two sends. Nothing
    // was generated yet, so the request goes out again on a fresh route, once.
    forgetRoute(model);
  }
}

interface PhalaStreamResult {
  text: string;
  provider: string;
  inputTokens: number;
  outputTokens: number;
  verified: boolean;
  // The model reached its output limit in the middle of the answer.
  cutOff: boolean;
  toolCalls: PhalaToolCall[];
}

export interface PhalaFunctionTool {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

interface ToolCallDelta {
  index?: number;
  id?: string;
  function?: { name?: string; arguments?: string };
}

interface StreamChunk {
  choices?: Array<{
    finish_reason?: string | null;
    delta?: {
      content?: string;
      reasoning?: string;
      reasoning_content?: string;
      tool_calls?: ToolCallDelta[];
    };
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: unknown;
}

interface StreamPhalaOptions {
  providerModelID: string;
  turns: PhalaMessage[];
  reasoningParams?: Record<string, unknown>;
  signal?: AbortSignal;
  tools?: PhalaFunctionTool[];
  // The call being written and its arguments so far, which are not complete JSON yet.
  onToolCall?: (name: string, args: string) => void;
}

function finishStreamText(
  text: string,
  status: { inReasoning: boolean; loopStopped: boolean; stopped: boolean },
  onToken: (token: string) => void,
): string {
  if (status.inReasoning) {
    text += REASONING_CLOSE;
    onToken(REASONING_CLOSE);
  }
  if (status.loopStopped) {
    text += REPETITION_NOTICE;
    onToken(REPETITION_NOTICE);
  }
  if (status.stopped) {
    if (!stripReasoning(text).trim()) throw new StoppedError();
    text += STOPPED_NOTICE;
    onToken(STOPPED_NOTICE);
  }
  return text;
}

export async function streamPhalaChat(
  opts: StreamPhalaOptions,
  onToken: (token: string) => void,
): Promise<PhalaStreamResult> {
  const answer = await askModel(
    opts.providerModelID,
    opts.turns,
    {
      stream: true,
      stream_options: { include_usage: true, continuous_usage_stats: true },
      ...(opts.tools?.length ? { tools: opts.tools } : {}),
      ...(opts.reasoningParams ?? {}),
    },
    opts.signal,
  );
  if (!answer.body) throw new Error("Empty response body");

  const reader = answer.body.getReader();
  const streamDecoder = new TextDecoder();
  let buffer = "";
  let text = "";
  const toolCalls: PhalaToolCall[] = [];
  let inputTokens = 0;
  let outputTokens = 0;
  let inReasoning = false;
  let loopStopped = false;
  let drainUntil: number | null = null;
  let cutOff = false;
  let stopped = false;
  const loopCut = createLoopGuard();

  for (;;) {
    let read: ReadableStreamReadResult<Uint8Array>;
    try {
      read = await reader.read();
    } catch (error) {
      if (!opts.signal?.aborted) throw error;
      stopped = true;
      break;
    }
    if (read.done) break;

    buffer += streamDecoder.decode(read.value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const event = line.slice("data:".length).trim();
      if (event === STREAM_END) continue;
      const chunk = JSON.parse(event) as StreamChunk;
      if (chunk.error) throw new HttpError("provider unavailable", 502);
      if (chunk.usage) {
        inputTokens = chunk.usage.prompt_tokens ?? inputTokens;
        outputTokens = chunk.usage.completion_tokens ?? outputTokens;
      }
      if (drainUntil !== null) {
        // Only an answer read to its end is known to be whole.
        if (Date.now() > drainUntil) {
          await reader.cancel();
          throw new UnverifiedAnswerError();
        }
        continue;
      }

      const choice = chunk.choices?.[0];
      if (choice?.finish_reason === "length") cutOff = true;
      const delta = choice?.delta;
      if (!delta) continue;

      const reasoning = delta.reasoning_content || delta.reasoning;
      if (reasoning) {
        if (!inReasoning) {
          inReasoning = true;
          text += REASONING_OPEN;
          onToken(REASONING_OPEN);
        }
        text += reasoning;
        onToken(reasoning);
      }

      if (delta.content) {
        if (inReasoning) {
          inReasoning = false;
          text += REASONING_CLOSE;
          onToken(REASONING_CLOSE);
        }
        text += delta.content;
        onToken(delta.content);
      }

      for (const [position, part] of (delta.tool_calls ?? []).entries()) {
        const t = part.index ?? position;
        const call = (toolCalls[t] ??= { id: "", type: "function", function: { name: "", arguments: "" } });
        if (part.id) call.id = part.id;
        if (part.function?.name) call.function.name += part.function.name;
        if (part.function?.arguments) {
          call.function.arguments += part.function.arguments;
          opts.onToolCall?.(call.function.name, call.function.arguments);
        }
      }

      const cut = loopCut(text);
      if (cut !== -1) {
        text = text.slice(0, cut);
        loopStopped = true;
        drainUntil = Date.now() + DRAIN_LIMIT_MS;
      }
    }
  }

  text = finishStreamText(text, { inReasoning, loopStopped, stopped }, onToken);

  return {
    text,
    provider: "phala",
    inputTokens,
    outputTokens,
    verified: !stopped,
    cutOff,
    toolCalls: toolCalls.filter(Boolean),
  };
}

export async function phalaCompletion(opts: {
  providerModelID: string;
  turns: PhalaMessage[];
  tools?: JsonTool[];
  reasoningParams?: Record<string, unknown>;
}): Promise<ToolResponse> {
  const tools = opts.tools ?? [];
  const answer = await askModel(
    opts.providerModelID,
    tools.length > 0 ? withToolInstructions(opts.turns, tools) : opts.turns,
    {
      ...(opts.reasoningParams ?? {}),
      ...(tools.length > 0 ? { response_format: { type: "json_object" } } : {}),
    },
  );
  const data = (await answer.json()) as { choices?: Array<{ message?: { content?: string | null } }> };
  const content = data.choices?.[0]?.message?.content ?? "";

  if (tools.length === 0) return { content, toolCalls: [] };
  return parseToolResponse(content, tools);
}
