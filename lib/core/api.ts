import { HttpError } from "@/lib/core/errors";

export const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8080";

export const IS_PRODUCTION_BUILD = process.env.NODE_ENV === "production";

let onSessionRejected: (() => void) | null = null;

export function setSessionRejectedHandler(handler: (() => void) | null): void {
  onSessionRejected = handler;
}

// A wrong password or code also answers 401 under /api/auth/, so only the profile check there means the
// session ended.
function sessionEnded(url: URL, response: Response): boolean {
  return response.status === 401 &&
    (!url.pathname.startsWith("/api/auth/") || url.pathname === "/api/auth/me");
}

/** HttpOnly cookie needs credentials: "include"; page fetch adds it for NEAR's SDK on API requests that don't omit it. */
function sendCookiesToAPI(): void {
  if (typeof window === "undefined") return;
  const native = window.fetch;
  if ((native as { karuiCookies?: boolean }).karuiCookies) return;
  const apiOrigin = new URL(API_URL).origin;

  const withCookies = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    if (url.origin !== apiOrigin || init?.credentials === "omit") return native.call(window, input, init);

    const send = async () => {
      const response = await native.call(window, input, { ...init, credentials: "include" });
      if (sessionEnded(url, response)) onSessionRejected?.();
      return response;
    };

    if (input instanceof Request) return send();

    const response = await send();
    const request = await identityRequest(response);
    if (!request) return response;

    const confirmed = await confirmIdentity(request);
    if (!confirmed) throw new NotConfirmedError(request.purpose);
    return send();
  };
  window.fetch = Object.assign(withCookies, { karuiCookies: true });
}

/** On 403 the page's fetch asks ConfirmIdentityHost for confirmation and resends once confirmed. */
export type IdentityRequest = { check: "password" | "two_factor"; purpose: "delete" | "settings" };

export class NotConfirmedError extends Error {
  constructor(purpose: IdentityRequest["purpose"]) {
    const message = purpose === "settings"
      ? "Not changed. Confirm it's you to change this."
      : "Not deleted. Confirm it's you to delete this.";
    super(message);
    this.name = "NotConfirmedError";
  }
}

export function deletionErrorText(error: unknown, fallback: string): string {
  return error instanceof NotConfirmedError ? error.message : fallback;
}

type IdentityState = {
  handler: ((request: IdentityRequest) => Promise<boolean>) | null;
  asking: { check: IdentityRequest["check"]; answer: Promise<boolean> } | null;
};

const identity: IdentityState = ((globalThis as { karuiIdentity?: IdentityState }).karuiIdentity ??= {
  handler: null,
  asking: null,
});

export function setIdentityHandler(next: IdentityState["handler"]): void {
  identity.handler = next;
}

function confirmIdentity(request: IdentityRequest): Promise<boolean> {
  const { asking } = identity;
  if (asking?.check === request.check) return asking.answer;

  const previous = asking?.answer ?? Promise.resolve(false);
  const answer: Promise<boolean> = previous
    .then(() => identity.handler?.(request) ?? false)
    .catch(() => false)
    .finally(() => {
      if (identity.asking?.answer === answer) identity.asking = null;
    });
  identity.asking = { check: request.check, answer };
  return answer;
}

async function identityRequest(response: Response): Promise<IdentityRequest | null> {
  if (response.status !== 403) return null;
  const body: unknown = await response.clone().json().catch(() => null);
  if (!body || typeof body !== "object") return null;

  const { code, check, purpose } = body as Record<string, unknown>;
  if (code !== "confirmation_required" || (check !== "password" && check !== "two_factor")) return null;
  return { check, purpose: purpose === "settings" ? "settings" : "delete" };
}

sendCookiesToAPI();

export function isLoopbackAPIURL(): boolean {
  let host: string;
  try {
    host = new URL(API_URL).hostname;
  } catch {
    return false;
  }
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

function isSecureAPIURL(): boolean {
  return API_URL.startsWith("https://");
}

// Attestation proxies require HTTPS to prevent report and key substitution. HTTP is allowed only for
// development loopback.
export function assertProxiedAPIURL(what: string): void {
  if (isSecureAPIURL()) return;
  if (!IS_PRODUCTION_BUILD && isLoopbackAPIURL()) return;

  throw new Error(
    `NEXT_PUBLIC_API_URL must use HTTPS so that ${what} goes through the Karui proxy. Got: ${API_URL}`,
  );
}

export const JSON_HEADERS: HeadersInit = { "Content-Type": "application/json" };

// A GET skips Content-Type: the header makes the browser ask the API for permission first. A form sets its
// own.
function jsonHeaders({ method = "GET", headers, body }: RequestInit): HeadersInit {
  const sendJSON = method !== "GET" && !(body instanceof FormData);
  if (!sendJSON) return { ...headers };
  return { ...JSON_HEADERS, ...headers };
}

// Bound stalled API reads at 30s; allow writes past the backend's 2-minute upload timeout so it enforces the
// limit first.
const READ_TIMEOUT_MS = 30_000;
const WRITE_TIMEOUT_MS = 150_000;

export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const timeout = method === "GET" ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS;
  const signal = init.signal ?? AbortSignal.timeout(timeout);
  try {
    return await fetch(input, { ...init, signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") {
      throw new Error("Karui took too long to answer. Please try again.");
    }
    if (error instanceof TypeError) {
      throw new Error("Can't reach Karui. Check your connection and try again.");
    }
    throw error;
  }
}

export const SESSION_EXPIRED_MESSAGE = "Your session has expired. Please sign in again.";

async function responseError(url: URL, response: Response): Promise<HttpError> {
  const data = (await response.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
    reset_at?: string;
  };
  const message = sessionEnded(url, response)
    ? SESSION_EXPIRED_MESSAGE
    : data.error || "Something went wrong. Please try again.";
  return new HttpError(message, response.status, { code: data.code, resetAt: data.reset_at });
}

export async function apiJSON<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const url = `${API_URL}${endpoint}`;
  const response = await apiFetch(url, {
    ...options,
    headers: jsonHeaders(options),
  });
  if (!response.ok) throw await responseError(new URL(url), response);
  if (response.status === 204) return null as unknown as T;
  return response.json();
}
