import { apiJSON } from "@/lib/core/api";
import { parseJSON } from "@/lib/core/json";
import type { ConnectorApi, ConnectorApp, ConnectorInfo, ConnectorRoute } from "@/lib/connectors/connectors";
import { appTokenFetch, connectorFetch } from "@/lib/connectors/connectorRelay";
import type { RelayResponse } from "@/lib/connectors/mcpSandbox";

// Every request goes through the connector's route, so the app's connect-src stays locked to our API. Apps
// that need Karui's client secret exchange codes in Karui's enclave (connectorRelay.ts).

export type OAuthGrant = {
  clientId: string;
  clientSecret?: string;
  tokenAuth?: TokenAuth;
  tokenEndpoint: string;
  resource?: string;
  app?: ConnectorApp;
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
};

export const SIGN_IN_CHANNEL = "karui-connector-sign-in";
const CALLBACK_PATH = "/connectors/callback";
const CLIENT_METADATA_URL = "https://karui.eu/oauth/client.json";
const SIGN_IN_TIMEOUT_MS = 10 * 60_000;
const REFRESH_MARGIN_MS = 60_000;

// Google returns a refresh token only for offline access, and only on a fresh consent.
const AUTHORIZE_EXTRAS: Partial<Record<ConnectorApp, Record<string, string>>> = {
  google: { access_type: "offline", prompt: "consent" },
  dropbox: { token_access_type: "offline" },
};

type ResourceMetadata = { resource?: string; authorization_servers?: string[]; scopes_supported?: string[] };

type TokenAuth = "none" | "client_secret_post" | "client_secret_basic";

type ServerMetadata = {
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
  client_id_metadata_document_supported?: boolean;
  token_endpoint_auth_methods_supported?: string[];
  grant_types_supported?: string[];
};

type SignInMessage = { state?: string; code?: string; error?: string; description?: string };

const TOKEN_AUTH_METHODS: readonly TokenAuth[] = ["none", "client_secret_post", "client_secret_basic"];

const NATIVE_OAUTH = {
  google: {
    authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
    token_endpoint: "https://oauth2.googleapis.com/token",
  },
  microsoft: {
    authorization_endpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    token_endpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
  },
  dropbox: {
    authorization_endpoint: "https://www.dropbox.com/oauth2/authorize",
    token_endpoint: "https://api.dropboxapi.com/oauth2/token",
  },
} satisfies Partial<Record<ConnectorApp, ServerMetadata>>;
const BOX_OAUTH = {
  authorization_endpoint: "https://account.box.com/api/oauth2/authorize",
  token_endpoint: "https://api.box.com/oauth2/token",
};

type TokenReply = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
};

// The browser pop-up, or what stands for it in the mobile apps: they open the address in the system's sign-in
// sheet, which gives control back only through a link of the app's own scheme.
export type SignInWindow = {
  readonly closed: boolean;
  readonly location: { href: string };
  readonly inApp?: true;
};

export const APP_STATE_PREFIX = "app.";

// The desktop app waits for its sign-in on a port of the user's computer and names it in the state. PKCE keeps the
// code useless to any other program that listens there.
export function desktopCallback(params: URLSearchParams): string | null {
  const port = Number(/^desktop\.(\d{4,5})\./.exec(params.get("state") ?? "")?.[1]);
  return port >= 1024 && port <= 65535 ? `http://127.0.0.1:${port}/?${params}` : null;
}

type SignInRequest = {
  name: string;
  serverUrl: string;
  route: ConnectorRoute;
  app?: ConnectorApp;
  api?: ConnectorApi;
  scopes?: string;
  registration?: ConnectorInfo["registration"];
  credentials?: { clientId: string; clientSecret: string };
  previous?: OAuthGrant;
  popup: SignInWindow;
  signal: AbortSignal;
};

export function redirectUri(): string {
  return `${window.location.origin}${CALLBACK_PATH}`;
}

// Opened straight from the click, before any await, so pop-up blockers let it through.
export function openSignInWindow(): Window | null {
  return window.open("about:blank", SIGN_IN_CHANNEL, "popup,width=520,height=720");
}

export function isExpiring(grant: OAuthGrant): boolean {
  return grant.expiresAt !== undefined && grant.expiresAt - Date.now() < REFRESH_MARGIN_MS;
}

async function getJSON(route: ConnectorRoute, url: string): Promise<unknown> {
  try {
    const res = await connectorFetch(route, { url, method: "GET", headers: { Accept: "application/json" } });
    return res.status === 200 ? parseJSON(res.body) : null;
  } catch {
    return null;
  }
}

export function parseChallenge(header: string): Record<string, string> {
  const params: Record<string, string> = {};
  for (const [, key, value] of header.matchAll(/(\w+)="([^"]*)"/g)) {
    params[key] = value;
  }
  return params;
}

function isResourceMetadata(value: unknown): value is ResourceMetadata {
  return !!value && typeof value === "object" &&
    Array.isArray((value as ResourceMetadata).authorization_servers);
}

function isServerMetadata(value: unknown): value is ServerMetadata {
  const m = value as ServerMetadata | null;
  return !!m && typeof m.authorization_endpoint === "string" && typeof m.token_endpoint === "string";
}

function pathOf(url: URL): string {
  return url.pathname === "/" ? "" : url.pathname;
}

async function resourceMetadata(
  serverUrl: string,
  route: ConnectorRoute,
): Promise<{ metadata?: ResourceMetadata; scope?: string }> {
  let challenge: Record<string, string> = {};
  try {
    const res = await connectorFetch(route, {
      url: serverUrl,
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 0,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "Karui", version: "1.0.0" },
        },
      }),
    });
    challenge = parseChallenge(res.wwwAuthenticate);
  } catch {
  }
  const url = new URL(serverUrl);
  const candidates = [
    challenge.resource_metadata,
    `${url.origin}/.well-known/oauth-protected-resource${pathOf(url)}`,
    `${url.origin}/.well-known/oauth-protected-resource`,
  ].filter((c): c is string => !!c);
  for (const candidate of candidates) {
    const metadata = await getJSON(route, candidate);
    if (isResourceMetadata(metadata)) return { metadata, scope: challenge.scope };
  }
  return { scope: challenge.scope };
}

export function serverMetadataURLs(issuer: string): string[] {
  const url = new URL(issuer);
  const path = pathOf(url).replace(/\/$/, "");
  if (!path) {
    return [
      `${url.origin}/.well-known/oauth-authorization-server`,
      `${url.origin}/.well-known/openid-configuration`,
    ];
  }
  return [
    `${url.origin}/.well-known/oauth-authorization-server${path}`,
    `${url.origin}/.well-known/openid-configuration${path}`,
    `${url.origin}${path}/.well-known/openid-configuration`,
  ];
}

async function serverMetadata(issuer: string, route: ConnectorRoute): Promise<ServerMetadata> {
  for (const candidate of serverMetadataURLs(issuer)) {
    const metadata = await getJSON(route, candidate);
    if (isServerMetadata(metadata)) return metadata;
  }
  throw new Error("Couldn't find where this app signs you in.");
}

type Client = Pick<OAuthGrant, "clientId" | "clientSecret" | "tokenAuth">;

// Re-registering would orphan the grants made under the old client, so a client from an earlier sign-in is
// reused.
async function clientFor(
  request: SignInRequest,
  metadata: ServerMetadata,
  route: ConnectorRoute,
): Promise<Client> {
  const { previous, app } = request;
  if (request.credentials) return { ...request.credentials, tokenAuth: "client_secret_post" };
  if (previous && previous.tokenEndpoint === metadata.token_endpoint && previous.app === app) {
    return {
      clientId: previous.clientId,
      clientSecret: previous.clientSecret,
      tokenAuth: previous.tokenAuth,
    };
  }
  if (app) {
    const { client_ids } = await apiJSON<{ client_ids: Record<string, string> }>("/api/connectors/apps");
    if (!client_ids[app]) throw new Error(`Signing in to ${request.name} isn't set up yet.`);
    return { clientId: client_ids[app] };
  }
  if (
    request.registration !== "dynamic" &&
    metadata.client_id_metadata_document_supported &&
    window.location.origin === new URL(CLIENT_METADATA_URL).origin
  ) {
    return { clientId: CLIENT_METADATA_URL };
  }
  if (!metadata.registration_endpoint) {
    throw new Error(
      `${request.name} doesn't let Karui sign in on its own. Add it with a token instead.`,
    );
  }

  const methods = metadata.token_endpoint_auth_methods_supported;
  const tokenAuth = TOKEN_AUTH_METHODS.find(
    (method) => Array.isArray(methods) && methods.includes(method),
  ) ?? "none";
  const grantTypes = metadata.grant_types_supported;
  const supportsRefresh = Array.isArray(grantTypes) && grantTypes.includes("refresh_token");
  const res = await connectorFetch(route, {
    url: metadata.registration_endpoint,
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      client_name: "Karui",
      client_uri: window.location.origin,
      redirect_uris: [redirectUri()],
      grant_types: supportsRefresh ? ["authorization_code", "refresh_token"] : ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: tokenAuth,
    }),
  });
  const data = parseJSON(res.body) as { client_id?: unknown; client_secret?: unknown } | null;
  if (res.status >= 300 || typeof data?.client_id !== "string") {
    throw new Error(`${request.name} didn't let Karui register for sign-in.`);
  }
  const clientSecret = typeof data.client_secret === "string" ? data.client_secret : undefined;
  if (tokenAuth !== "none" && !clientSecret) {
    throw new Error(`${request.name} didn't return the secret for its OAuth client.`);
  }
  return { clientId: data.client_id, clientSecret, tokenAuth };
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomToken(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function codeChallenge(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
}

function waitForCode(state: string, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const channel = new BroadcastChannel(SIGN_IN_CHANNEL);
    const finish = () => {
      channel.close();
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      finish();
      reject(new DOMException("Sign-in cancelled", "AbortError"));
    };
    const timer = setTimeout(() => {
      finish();
      reject(new Error("Signing in took too long. Try again."));
    }, SIGN_IN_TIMEOUT_MS);
    channel.onmessage = (event: MessageEvent<SignInMessage | null>) => {
      if (event.data?.state !== state) return;
      finish();
      if (event.data.code) resolve(event.data.code);
      else reject(new Error(event.data.description || "The app didn't finish signing you in."));
    };
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  });
}

function tokenReply(res: RelayResponse): TokenReply & { ok: boolean; status: number } {
  const data = (parseJSON(res.body) ?? {}) as TokenReply;
  return {
    ...data,
    status: res.status,
    ok: res.status < 300 && typeof data.access_token === "string" && !data.error,
  };
}

function basicCredential(value: string): string {
  return new URLSearchParams({ value }).toString().slice("value=".length);
}

async function requestToken(
  grant: Client & Pick<OAuthGrant, "app" | "tokenEndpoint">,
  route: ConnectorRoute,
  params: Record<string, string>,
) {
  if (grant.app) return tokenReply(await appTokenFetch(grant.app, params));
  const form = new URLSearchParams({ ...params, client_id: grant.clientId });
  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
    Accept: "application/json",
  };
  if (grant.clientSecret && grant.tokenAuth === "client_secret_basic") {
    const credentials = `${basicCredential(grant.clientId)}:${basicCredential(grant.clientSecret)}`;
    headers.Authorization = `Basic ${btoa(credentials)}`;
    form.delete("client_id");
  } else if (grant.clientSecret) {
    form.set("client_secret", grant.clientSecret);
  }
  return tokenReply(
    await connectorFetch(route, {
      url: grant.tokenEndpoint,
      method: "POST",
      headers,
      body: form.toString(),
    }),
  );
}

function withTokens(base: Omit<OAuthGrant, "accessToken">, reply: TokenReply): OAuthGrant {
  return {
    ...base,
    accessToken: reply.access_token as string,
    refreshToken: reply.refresh_token ?? base.refreshToken,
    expiresAt: typeof reply.expires_in === "number" ? Date.now() + reply.expires_in * 1000 : undefined,
  };
}

export async function signIn(request: SignInRequest): Promise<OAuthGrant> {
  const { popup, signal, app, credentials } = request;
  const route: ConnectorRoute = app || credentials ? "server" : request.route;

  let native: ServerMetadata | undefined;
  if (credentials) {
    native = BOX_OAUTH;
  } else if (app === "microsoft" || app === "dropbox") {
    native = NATIVE_OAUTH[app];
  } else if (request.api) {
    native = NATIVE_OAUTH.google;
  }
  const { metadata: resource, scope } = native ? {} : await resourceMetadata(request.serverUrl, route);
  let metadata = native;
  if (!metadata) {
    const issuer = resource?.authorization_servers?.[0] ?? new URL(request.serverUrl).origin;
    metadata = await serverMetadata(issuer, route);
  }
  const client = await clientFor(request, metadata, route);
  signal.throwIfAborted();
  if (popup.closed) throw new Error("The sign-in window was closed. Try again.");

  const verifier = randomToken();
  const state = `${popup.inApp ? APP_STATE_PREFIX : ""}${randomToken()}`;
  const resourceUrl = resource?.resource ?? request.serverUrl;
  const authorize = new URL(metadata.authorization_endpoint);
  const params: Record<string, string> = {
    response_type: "code",
    client_id: client.clientId,
    redirect_uri: redirectUri(),
    code_challenge: await codeChallenge(verifier),
    code_challenge_method: "S256",
    state,
  };
  if (app) Object.assign(params, AUTHORIZE_EXTRAS[app]);
  else if (!credentials) params.resource = resourceUrl;
  const scopes = request.scopes ?? scope ?? resource?.scopes_supported?.join(" ");
  if (scopes) params.scope = app === "microsoft" ? `${scopes} offline_access` : scopes;
  for (const [key, value] of Object.entries(params)) authorize.searchParams.set(key, value);

  const code = waitForCode(state, signal);
  popup.location.href = authorize.toString();

  const base = {
    ...client,
    tokenEndpoint: metadata.token_endpoint,
    app,
    resource: app || credentials ? undefined : resourceUrl,
  };
  const reply = await requestToken(base, route, {
    grant_type: "authorization_code",
    code: await code,
    code_verifier: verifier,
    redirect_uri: redirectUri(),
    ...(base.resource ? { resource: base.resource } : {}),
  });
  if (!reply.ok) {
    throw new Error(
      reply.error_description || `${request.name} didn't accept the sign-in. Try again.`,
    );
  }
  const normalizeScope = app === "microsoft"
    ? (value: string) => value.toLowerCase().replace(/^https:\/\/graph\.microsoft\.com\//, "")
    : (value: string) => value;
  const granted = reply.scope?.split(/\s+/).map(normalizeScope);
  if (
    request.api &&
    granted &&
    request.scopes?.split(/\s+/).some((scope) => !granted.includes(normalizeScope(scope)))
  ) {
    throw new Error(`Allow the requested permissions to connect ${request.name}.`);
  }
  return withTokens(base, reply);
}

// null means the grant is gone (no refresh token, or the app refused it) and the user has to sign in again.
// An app that is only down throws instead, so a passing outage doesn't sign anyone out.
export async function refreshGrant(grant: OAuthGrant, route: ConnectorRoute): Promise<OAuthGrant | null> {
  if (!grant.refreshToken) return null;
  const reply = await requestToken(grant, grant.app ? "server" : route, {
    grant_type: "refresh_token",
    refresh_token: grant.refreshToken,
    ...(grant.resource ? { resource: grant.resource } : {}),
  });
  if (reply.ok) return withTokens(grant, reply);
  if (reply.error || reply.status === 400 || reply.status === 401) return null;
  throw new Error("Couldn't renew the sign-in. Try again in a moment.");
}
