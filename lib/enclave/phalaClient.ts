import type { AttestationReport, ReceiptEnvelope, WorkloadKeyset } from "@phala/aci-verifier";
import { onSessionCleared } from "@/lib/account/session";
import { API_URL, apiFetch, assertProxiedAPIURL } from "@/lib/core/api";
import { CALL_DRAIN_LIMIT_MS, createLoopGuard, REPETITION_NOTICE, type StopAt } from "@/lib/messages/repetition";
import { HttpError, StoppedError, UnverifiedAnswerError } from "@/lib/core/errors";
import { STOPPED_NOTICE } from "@/lib/messages/messageBlocks";
import { toHex } from "@/lib/enclave/hex";
import { parseToolResponse, withToolInstructions, type JsonTool, type ToolResponse } from "@/lib/enclave/jsonTools";
import { confirmUnreviewedGateway } from "@/lib/enclave/gatewayConsent";
import { concatBytes, PHALA_E2EE_ALGO, sealExchange, type PhalaMessage, type PhalaToolCall, type SealedExchange } from "@/lib/enclave/phalaE2ee";
import { gatewayRelease, type GatewayRelease } from "@/lib/enclave/phalaGateway";
import { enclaveMeasurement, isPhalaGateway } from "@/lib/enclave/phalaIdentity";
import { forgetRoute, modelRoute } from "@/lib/enclave/phalaSessions";
import { verifiedTinfoilRouter, type TinfoilRouter } from "@/lib/enclave/tinfoilVerifier";

const STREAM_END = "data: [DONE]";

interface GatewayKey {
  encryptionKey: string;
  // What the gateway's receipts must be signed under.
  keyset: WorkloadKeyset;
  keysetDigest: string;
  measurement: string;
  release: GatewayRelease;
  checkedAt: Date;
}

let gatewayKey: (GatewayKey & { staleAfter: number }) | null = null;
let pendingGatewayKey: Promise<GatewayKey> | null = null;

onSessionCleared(() => {
  gatewayKey = null;
  pendingGatewayKey = null;
});

export function isPhalaVerified(): boolean {
  return gatewayKey !== null && gatewayKey.staleAfter > Math.floor(Date.now() / 1000);
}

const verifiedListeners = new Set<() => void>();

export function onPhalaVerified(listener: () => void): () => void {
  verifiedListeners.add(listener);
  return () => verifiedListeners.delete(listener);
}

interface ReportExtras {
  attestation?: { freshness?: { stale_after?: number }; evidence?: { quote?: unknown; app_compose?: string; event_log?: unknown } };
}

const UNVERIFIED = "Phala's attestation didn't verify in your browser, so nothing was sent.";

// Checks the verifier cannot skip. The library doesn't check who runs the gateway, so isPhalaGateway does. The TLS pin (id-6) is out of a browser's reach; encrypting to the verified key stands in for it.
const REQUIRED_CHECKS = ["id-1", "id-2", "id-3", "id-4"];

// Intel's quote collateral comes through /api/pccs, the only host the CSP allows. Intel signs it, so the relay cannot forge it.
async function verifyGateway(report: AttestationReport & ReportExtras, nonce: string): Promise<GatewayKey> {
  const { reportTranscript } = await import("@phala/aci-verifier");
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
  const { ok, keyset, workloadKeysetDigest } = transcript.verification;
  if (!ok || !keyset || !workloadKeysetDigest) throw new Error(UNVERIFIED);
  const evidence = report.attestation?.evidence;
  if (!evidence || !(await isPhalaGateway(evidence))) {
    console.warn("[karui] Phala attestation: not Phala's gateway on a reviewed system");
    throw new Error(UNVERIFIED);
  }
  // Only the keyset is attested, so only it can say which encryption the gateway speaks; there is no older one to fall back to.
  const encryptionKey = keyset.e2ee_public_keys.find((k) => k.algo === PHALA_E2EE_ALGO)?.public_key;
  if (!encryptionKey) throw new Error("Phala no longer offers the encryption Karui uses");
  return {
    encryptionKey,
    keyset,
    keysetDigest: workloadKeysetDigest,
    measurement: enclaveMeasurement(String(evidence.quote)),
    release: await gatewayRelease(evidence.app_compose),
    checkedAt: new Date(),
  };
}

// The prewarm and a send that starts before it finishes share one attestation.
function getGatewayKey(): Promise<GatewayKey> {
  if (gatewayKey && gatewayKey.staleAfter > Math.floor(Date.now() / 1000)) return Promise.resolve(gatewayKey);
  if (!pendingGatewayKey) {
    const pending = fetchGatewayKey().finally(() => {
      if (pendingGatewayKey === pending) pendingGatewayKey = null;
    });
    pendingGatewayKey = pending;
  }
  return pendingGatewayKey;
}

// Verified before the first send so it doesn't wait for attestation; a failure shows up on that send instead.
export function prewarmPhala(model: string): void {
  getGatewayKey().catch(() => {});
  modelRoute(model).catch(() => {});
}

async function fetchGatewayKey(): Promise<GatewayKey> {
  const now = Math.floor(Date.now() / 1000);
  // Over plain http anyone on the way could swap the key for their own.
  assertProxiedAPIURL("attestation Phala");
  const nonce = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const response = await apiFetch(`${API_URL}/api/phala/attestation?nonce=${nonce}`);
  if (!response.ok) throw new Error("Could not fetch Phala's encryption key (attestation)");
  const report = (await response.json()) as AttestationReport & ReportExtras;
  const verified = await verifyGateway(report, nonce);

  // Re-fetched once the report says it's stale, at the latest after an hour.
  const staleAfter = Math.min(report.attestation?.freshness?.stale_after ?? now + 3600, now + 3600);
  gatewayKey = { ...verified, staleAfter };
  verifiedListeners.forEach((listener) => listener());
  return gatewayKey;
}

export interface PhalaVerification {
  checkedAt: Date;
  measurement: string;
  encryptionKey: string;
  release: GatewayRelease;
  // Null when the gateway alone checks the model's host.
  router: TinfoilRouter | null;
}

/** What this browser checked before sending to the model, checking it now if it hasn't yet. */
export async function phalaVerification(model: string): Promise<PhalaVerification> {
  const [gateway, route] = await Promise.all([getGatewayKey(), modelRoute(model)]);
  return {
    checkedAt: gateway.checkedAt,
    measurement: gateway.measurement,
    encryptionKey: gateway.encryptionKey,
    release: gateway.release,
    router: route.tinfoil ? verifiedTinfoilRouter() : null,
  };
}

// The encryption shows who wrote each object of the answer, but objects can still be dropped, repeated or reordered on
// the way. The receipt ties these exact bytes to the attested gateway and names the host that answered.
async function verifyReceipt(response: Response, body: Uint8Array, sealed: SealedRequest): Promise<void> {
  try {
    const id = response.headers.get("X-Receipt-Id");
    if (!id) throw new Error("no X-Receipt-Id");
    const fetched = await apiFetch(`${API_URL}/api/phala/receipts/${encodeURIComponent(id)}`);
    if (!fetched.ok) throw new Error(`receipt HTTP ${fetched.status}`);
    const { verifyReceipt: verify, checkResponseBodyHash, findEvent } = await import("@phala/aci-verifier");
    const result = await verify((await fetched.json()) as ReceiptEnvelope, sealed.gateway.keyset, sealed.gateway.keysetDigest);
    if (!result.ok || !result.payload) throw new Error(JSON.stringify(result.checks));
    if (!(await checkResponseBodyHash(result.payload, body))) throw new Error("response bytes don't match the receipt");
    const served = findEvent(result.payload, "upstream.verified");
    if (served?.result !== "verified" || !sealed.sessionIds.includes(String(served.session_id))) {
      throw new Error("the answer came from a host other than the pinned ones");
    }
  } catch (error) {
    console.warn("[karui] Phala receipt:", error);
    throw new UnverifiedAnswerError();
  }
}

export type PhalaTurn = PhalaMessage;

interface SealedRequest extends SealedExchange {
  gateway: GatewayKey;
  model: string;
  sessionIds: string[];
}

async function sealRequest(
  model: string,
  turns: PhalaTurn[],
  extra: Record<string, unknown>,
  phase?: "compression"
): Promise<SealedRequest> {
  const [gateway, { sessionIds }] = await Promise.all([getGatewayKey(), modelRoute(model)]);
  if (!gateway.release.reviewed) await confirmUnreviewedGateway(gateway.release.composeHash);
  const exchange = await sealExchange(gateway.encryptionKey, {
    ...extra,
    model,
    messages: turns,
    // aci_verified: only an upstream the gateway attested may get the prompt;
    // without it a model can be routed to a host that sees plaintext.
    provider: { aci_verified: true, aci_session_ids: sessionIds },
  });

  return {
    ...exchange,
    headers: { "Content-Type": "application/json", ...exchange.headers, ...(phase ? { "X-Karui-Phase": phase } : {}) },
    gateway,
    model,
    sessionIds,
  };
}

async function throwForStatus(response: Response, sealed: SealedRequest): Promise<void> {
  if (response.status === 412 || response.status >= 500) forgetRoute(sealed.model);
  if (response.ok) {
    // Only for a clearer message: an answer in the clear would not pass readObject either.
    if (response.headers.get("X-E2EE-Applied") !== "true") {
      throw new Error("Phala answered without end-to-end encryption, so Karui refused the answer.");
    }
    return;
  }
  const data = (await response.json().catch(() => ({}))) as {
    error?: string | { message?: string };
    code?: string;
    reset_at?: string;
  };
  const message = (typeof data.error === "string" ? data.error : data.error?.message) || `HTTP error ${response.status}`;
  throw new HttpError(message, response.status, { code: data.code, resetAt: data.reset_at });
}

// Phala re-verifies a host before its old session expires, so a pin can go stale between two sends. Nothing was
// generated yet, so the request is sealed again (new nonce) on a fresh route, once.
async function postSealed(
  seal: () => Promise<SealedRequest>,
  post: (sealed: SealedRequest) => Promise<Response>
): Promise<{ response: Response; sealed: SealedRequest }> {
  let sealed = await seal();
  let response = await post(sealed);
  if (response.status === 412) {
    forgetRoute(sealed.model);
    await response.body?.cancel().catch(() => {});
    sealed = await seal();
    response = await post(sealed);
  }
  await throwForStatus(response, sealed);
  return { response, sealed };
}

export interface PhalaStreamResult {
  text: string;
  provider: string;
  inputTokens: number;
  outputTokens: number;
  // False when the user stopped the answer before its receipt could be checked.
  verified: boolean;
  toolCalls: PhalaToolCall[];
}

/**
 * A function the model may call natively. Phala's E2EE leaves tool definitions and call names readable to everyone
 * on the way (spec §10.8), so a definition must be the same for every user and say nothing about them.
 */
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
  id?: string;
  choices?: Array<{
    index?: number;
    delta?: { content?: string; reasoning?: string; reasoning_content?: string; tool_calls?: ToolCallDelta[] };
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

export async function streamPhalaChat(
  opts: {
    providerModelID: string;
    turns: PhalaTurn[];
    reasoningParams?: Record<string, unknown>;
    signal?: AbortSignal;
    stopAt?: StopAt;
    tools?: PhalaFunctionTool[];
  },
  onToken: (token: string) => void
): Promise<PhalaStreamResult> {
  const model = opts.providerModelID;
  const { response, sealed } = await postSealed(
    () =>
      sealRequest(model, opts.turns, {
        stream: true,
        // Usage in every chunk lets our proxy bill a stopped answer for what was generated, not the whole hold.
        stream_options: { include_usage: true, continuous_usage_stats: true },
        ...(opts.tools?.length ? { tools: opts.tools } : {}),
        ...(opts.reasoningParams ?? {}),
      }),
    (sealed) =>
      fetch(`${API_URL}/api/phala/v1/chat/completions`, {
        method: "POST",
        headers: sealed.headers,
        body: sealed.body,
        signal: opts.signal,
      }).catch((error: unknown) => {
        if (opts.signal?.aborted) throw new StoppedError();
        throw error;
      })
  );
  if (!response.body) throw new Error("Empty response body");

  const reader = response.body.getReader();
  const refuse = async (): Promise<never> => {
    await reader.cancel();
    throw new UnverifiedAnswerError();
  };
  const open = async (chunk: StreamChunk, index: number, name: string, value: string): Promise<string> =>
    (await sealed.openField(chunk.id, `choices.${index}.delta.${name}`, value)) ?? refuse();

  const streamDecoder = new TextDecoder();
  const received: Uint8Array[] = [];
  let buffer = "";
  let text = "";
  const toolCalls: PhalaToolCall[] = [];
  let inputTokens = 0;
  let outputTokens = 0;
  let inReasoning = false;
  let loopStopped = false;
  let drainUntil: number | null = null;
  let drainTimedOut = false;
  let stopped = false;
  const loopCut = createLoopGuard();

  while (!drainTimedOut) {
    let read: ReadableStreamReadResult<Uint8Array>;
    try {
      read = await reader.read();
    } catch (error) {
      if (!opts.signal?.aborted) throw error;
      stopped = true;
      break;
    }
    if (read.done) {
      if (buffer.trim() && buffer.trim() !== STREAM_END) return refuse();
      break;
    }
    received.push(read.value);

    buffer += streamDecoder.decode(read.value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      const event = line.trim();
      // A line starting with ":" is a comment that keeps the connection open.
      if (!event || event.startsWith(":") || event === STREAM_END) continue;
      const chunk = event.startsWith("data:") ? await sealed.readObject<StreamChunk>(event.slice("data:".length)) : null;
      if (!chunk) return refuse();
      if (chunk.usage) {
        inputTokens = chunk.usage.prompt_tokens ?? inputTokens;
        outputTokens = chunk.usage.completion_tokens ?? outputTokens;
      }
      // Past a tool call or repetition cut, the rest is read only for the receipt; nothing more is shown.
      if (drainUntil !== null) {
        if (Date.now() > drainUntil) {
          drainTimedOut = true;
          await reader.cancel();
          break;
        }
        continue;
      }

      const choice = chunk.choices?.[0];
      const delta = choice?.delta;
      if (!choice || !delta) continue;
      const index = choice.index ?? 0;

      const reasoningName = delta.reasoning_content ? "reasoning_content" : delta.reasoning ? "reasoning" : null;
      if (reasoningName) {
        const reasoning = await open(chunk, index, reasoningName, delta[reasoningName] as string);
        if (reasoning) {
          if (!inReasoning) {
            inReasoning = true;
            text += "<reasoning>";
            onToken("<reasoning>");
          }
          text += reasoning;
          onToken(reasoning);
        }
      }

      if (delta.content) {
        const content = await open(chunk, index, "content", delta.content);
        if (content) {
          if (inReasoning) {
            inReasoning = false;
            text += "</reasoning>";
            onToken("</reasoning>");
          }
          text += content;
          onToken(content);
        }
      }

      for (const [position, part] of (delta.tool_calls ?? []).entries()) {
        const t = part.index ?? position;
        const call = (toolCalls[t] ??= { id: "", type: "function", function: { name: "", arguments: "" } });
        if (part.id) call.id = part.id;
        if (part.function?.name) call.function.name += part.function.name;
        if (part.function?.arguments) {
          call.function.arguments += await open(chunk, index, `tool_calls.${t}.function.arguments`, part.function.arguments);
        }
      }

      const cut = loopCut(text);
      if (cut !== -1) {
        text = text.slice(0, cut);
        loopStopped = true;
        drainUntil = Date.now() + CALL_DRAIN_LIMIT_MS;
        continue;
      }
      const call = opts.stopAt?.(text) ?? -1;
      if (call !== -1) {
        text = text.slice(0, call);
        drainUntil = Date.now() + CALL_DRAIN_LIMIT_MS;
      }
    }
  }
  if (drainTimedOut) throw new UnverifiedAnswerError();
  const verified = !stopped;
  if (verified) await verifyReceipt(response, concatBytes(received), sealed);

  if (inReasoning) {
    text += "</reasoning>";
    onToken("</reasoning>");
  }
  if (loopStopped) {
    text += REPETITION_NOTICE;
    onToken(REPETITION_NOTICE);
  }
  if (stopped) {
    if (!text.replace(/<reasoning>[\s\S]*?<\/reasoning>/g, "").trim()) throw new StoppedError();
    text += STOPPED_NOTICE;
    onToken(STOPPED_NOTICE);
  }

  return { text, provider: "phala", inputTokens, outputTokens, verified, toolCalls: toolCalls.filter(Boolean) };
}

export async function phalaCompletion(opts: {
  providerModelID: string;
  turns: PhalaTurn[];
  tools?: JsonTool[];
  reasoningParams?: Record<string, unknown>;
  /** The phase declaration for the proxy — it decides which pool this call bills to. */
  phase?: "compression";
  /** Tells our proxy not to discount the base prompt this call doesn't carry. */
  withoutBasePrompt?: boolean;
}): Promise<ToolResponse> {
  const model = opts.providerModelID;
  const tools = opts.tools ?? [];
  const { response, sealed } = await postSealed(
    () =>
      sealRequest(
        model,
        tools.length > 0 ? withToolInstructions(opts.turns, tools) : opts.turns,
        {
          ...(opts.reasoningParams ?? {}),
          ...(tools.length > 0 ? { response_format: { type: "json_object" } } : {}),
        },
        opts.phase
      ),
    (sealed) =>
      fetch(`${API_URL}/api/phala/v1/chat/completions`, {
        method: "POST",
        headers: opts.withoutBasePrompt ? { ...sealed.headers, "X-Karui-Base-Prompt": "none" } : sealed.headers,
        body: sealed.body,
      })
  );
  const body = new Uint8Array(await response.arrayBuffer());
  await verifyReceipt(response, body, sealed);

  const data = await sealed.readObject<{
    id?: string;
    choices?: Array<{ index?: number; message?: { content?: string | null } }>;
  }>(new TextDecoder().decode(body));
  if (!data) throw new UnverifiedAnswerError();
  const choice = data.choices?.[0];
  const sealedContent = choice?.message?.content;
  const content = sealedContent ? await sealed.openField(data.id, `choices.${choice?.index ?? 0}.message.content`, sealedContent) : "";
  if (content === null) throw new UnverifiedAnswerError();

  if (tools.length === 0) return { content, toolCalls: [] };
  return parseToolResponse(content, tools);
}
