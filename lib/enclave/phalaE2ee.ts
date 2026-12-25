import { KEM_MLKEM768_X25519 } from "@panva/hpke-noble";
import { BHttpDecoder, BHttpRequestStreamEncoder } from "bhttp-ts";
import { AEAD_AES_256_GCM, CipherSuite, KDF_HKDF_SHA256 } from "hpke";
import {
  ChunkedOHTTPClient,
  type ChunkedRequestContext,
  type ChunkedResponseContext,
  frameChunk,
  KeyConfig,
  Limits,
  parseFramedChunk,
} from "ohttp-ts";
import { base64ToUint8Array } from "@/lib/account/crypto";
import { UnverifiedAnswerError } from "@/lib/core/errors";
import { fromHex } from "@/lib/enclave/hex";

// Phala's E2EE v3, Oblivious HTTP behind a relay that holds the API key:
// https://github.com/Dstack-TEE/private-ai-gateway/blob/main/spec/ohttp-e2ee.md. The whole request and the whole
// answer are sealed, and the last sealed chunk marks the end, so nothing on the way can be read, changed or cut.

export const PHALA_E2EE_ALGO = "ohttp-mlkem768-x25519-hkdf-sha256-aes-256-gcm";

const SUITE = new CipherSuite(KEM_MLKEM768_X25519, KDF_HKDF_SHA256, AEAD_AES_256_GCM);
const GATEWAY_HOST = "inference.phala.com";
const CHAT_PATH = "/v1/chat/completions";
const RESPONSE_NONCE_BYTES = 32;
const DATE_PROBLEM = "https://iana.org/assignments/http-problem-types#date";
// The gateway's window of 300 seconds and one for rounding (spec §7).
const CLOCK_BEHIND_MS = 301_000;

const encoder = new TextEncoder();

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

export type SealedRequest = Uint8Array<ArrayBuffer>;

function concatBytes(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function gatewayClient(keyConfig: string): ChunkedOHTTPClient {
  const config = KeyConfig.select(SUITE, [KeyConfig.parse(fromHex(keyConfig))]);
  return new ChunkedOHTTPClient(SUITE, config);
}

async function seal(
  client: ChunkedOHTTPClient,
  date: string,
  body: Uint8Array,
): Promise<{ sealed: SealedRequest; context: ChunkedRequestContext }> {
  const message = new BHttpRequestStreamEncoder();
  const headers = new Headers({ "content-type": "application/json", date });
  const plain = concatBytes([
    message.encodePreamble("POST", "https", GATEWAY_HOST, CHAT_PATH, headers),
    message.encodeContentChunk(body),
    message.encodeEnd(),
  ]);
  const context = await client.createRequestContext();
  const parts = [context.header];
  for (let start = 0; start < plain.length; start += Limits.MAX_CHUNK_SIZE) {
    const chunk = plain.subarray(start, start + Limits.MAX_CHUNK_SIZE);
    const last = start + Limits.MAX_CHUNK_SIZE >= plain.length;
    parts.push(frameChunk(await (last ? context.sealFinalChunk(chunk) : context.sealChunk(chunk)), last));
  }
  return { sealed: concatBytes(parts), context };
}

// The relay's event stream (spec §5.2). Each event carries one sealed chunk, the first one behind the nonce. What
// else an event says is for the relay, which could have written it.
function openEvents(context: ChunkedRequestContext): TransformStream<Uint8Array, Uint8Array> {
  const decoder = new TextDecoder();
  let text = "";
  let answer: ChunkedResponseContext | null = null;
  let complete = false;

  const openEvent = async (data: string): Promise<Uint8Array> => {
    let sealed = base64ToUint8Array((JSON.parse(data) as { chunk: string }).chunk);
    if (!answer) {
      answer = await context.createResponseContext(sealed.slice(0, RESPONSE_NONCE_BYTES));
      sealed = sealed.subarray(RESPONSE_NONCE_BYTES);
    }
    const chunk = parseFramedChunk(sealed, { endOfStream: true });
    if (!chunk || chunk.bytesConsumed !== sealed.length) throw new Error("not one whole chunk");
    if (!chunk.isFinal) return answer.openChunk(chunk.ciphertext);
    const opened = await answer.openFinalChunk(chunk.ciphertext);
    complete = true;
    return opened;
  };

  return new TransformStream({
    async transform(bytes, controller) {
      text += decoder.decode(bytes, { stream: true });
      const lines = text.split("\n");
      text = lines.pop() ?? "";
      for (const line of lines) {
        if (complete || !line.startsWith("data:")) continue;
        try {
          controller.enqueue(await openEvent(line.slice("data:".length)));
        } catch (error) {
          console.warn("[karui] Phala answer:", error);
          throw new UnverifiedAnswerError();
        }
      }
    },
    flush() {
      if (!complete) throw new UnverifiedAnswerError();
    },
  });
}

/** The gateway's clock when it refused the request's date, otherwise null. */
async function refusedAt(response: Response): Promise<number | null> {
  if (response.status !== 400 || !response.headers.get("content-type")?.startsWith("application/problem+json")) {
    return null;
  }
  const problem = (await response.clone().json()) as { type?: unknown };
  return problem.type === DATE_PROBLEM ? Date.parse(response.headers.get("date") ?? "") : null;
}

// The gateway's clock minus this device's, learned only from sealed answers.
let clockOffsetMs = 0;

/**
 * Seals a chat request to the attested key and opens the gateway's answer. Reading its body fails with
 * UnverifiedAnswerError unless the gateway wrote every byte and the end arrived. `post` takes the sealed request to
 * the relay and returns its event stream.
 */
export async function exchangeSealed(
  keyConfig: string,
  request: object,
  post: (sealed: SealedRequest) => Promise<ReadableStream<Uint8Array>>,
): Promise<Response> {
  const client = gatewayClient(keyConfig);
  const body = encoder.encode(JSON.stringify(request));
  for (let resealed = false; ; resealed = true) {
    const dateMs = Math.floor((Date.now() + clockOffsetMs) / 1000) * 1000;
    const started = performance.now();
    const { sealed, context } = await seal(client, new Date(dateMs).toUTCString(), body);
    const events = await post(sealed);
    const answer = await new BHttpDecoder().decodeResponseStream(events.pipeThrough(openEvents(context)));
    const gatewayMs = await refusedAt(answer);
    if (gatewayMs === null) return answer;

    // Only a request that was too old when it was sent can never run. Any other could have been held back on the way
    // and run later, so sending it again could run it twice.
    const neverRuns = gatewayMs - (dateMs + performance.now() - started) > CLOCK_BEHIND_MS;
    if (!Number.isNaN(gatewayMs)) clockOffsetMs = gatewayMs - Date.now();
    if (resealed || !neverRuns) {
      throw new Error("Phala refused the message because this device's clock doesn't match its own. Send it again.");
    }
  }
}
