// Connectors and their OAuth grants stay on this device, encrypted with the account's AES key. They are never synced to the backend.

import { encryptMessage, decryptMessage } from "@/lib/account/crypto";
import { ensureAesKey, getUser, onSessionCleared } from "@/lib/account/session";
import { listTools, forgetServer, type McpServer, type McpTool } from "@/lib/connectors/mcpClient";
import { isExpiring, refreshGrant, signIn, type OAuthGrant } from "@/lib/connectors/mcpOAuth";
import { CONNECTOR_CATALOG, isGoogleConnector, type ConnectorApi, type ConnectorInfo, type ConnectorRoute, type ConnectorSetup } from "@/lib/connectors/connectors";
import { googleRequest, googleTools } from "@/lib/connectors/googleWorkspace";

const STORAGE_PREFIX = "karui-connectors:";
export const CONNECTORS_UPDATED_EVENT = "karui-connectors-updated";

export type UserConnectorTool = {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  readOnly: boolean;
};

export type UserConnector = {
  id: string;
  name: string;
  url: string;
  route: ConnectorRoute;
  catalogId?: string;
  api?: ConnectorApi;
  googleAccountId?: string;
  token?: string;
  oauth?: OAuthGrant;
  signedOut?: boolean;
  tools: UserConnectorTool[];
  addedAt: string;
  documents?: Record<string, GoogleDocument>;
};

export type GoogleDocument = { id: string; revisionId?: string };

let cache: { userId: string; list: UserConnector[] } | null = null;

onSessionCleared(() => {
  cache = null;
});

// Another tab may have refreshed a token: OAuth servers rotate refresh tokens, and writing back a stale one would
// revoke the whole sign-in.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key?.startsWith(STORAGE_PREFIX)) cache = null;
  });
}

function storageKey(): string | null {
  const user = getUser();
  return user ? `${STORAGE_PREFIX}${user.id}` : null;
}

async function requireKey(): Promise<CryptoKey> {
  const key = await ensureAesKey();
  if (!key) throw new Error("Encryption key unavailable — please sign in again.");
  return key;
}

function isConnector(value: unknown): value is UserConnector {
  const c = value as UserConnector | null;
  return !!c && typeof c.id === "string" && typeof c.name === "string" && typeof c.url === "string" && Array.isArray(c.tools);
}

async function withLock<T>(name: string, run: () => Promise<T>): Promise<T> {
  if (typeof navigator === "undefined" || !navigator.locks) return run();
  return navigator.locks.request(name, run);
}

export async function loadConnectors(options: { fresh?: boolean } = {}): Promise<UserConnector[]> {
  const user = getUser();
  const storage = storageKey();
  if (!user || !storage) return [];
  if (!options.fresh && cache?.userId === user.id) return cache.list;

  let list: UserConnector[] = [];
  try {
    const stored = localStorage.getItem(storage);
    if (stored) {
      const parsed: unknown = JSON.parse(await decryptMessage(await requireKey(), stored));
      if (Array.isArray(parsed)) list = parsed.filter(isConnector);
    }
  } catch {
    list = [];
  }
  cache = { userId: user.id, list };
  return list;
}

// Every write starts from what is stored now, under a lock shared by all tabs.
async function mutate(change: (list: UserConnector[]) => UserConnector[]): Promise<UserConnector[]> {
  const user = getUser();
  const storage = storageKey();
  if (!user || !storage) throw new Error("You're signed out.");
  return withLock(storage, async () => {
    const list = change(await loadConnectors({ fresh: true }));
    const ciphertext = await encryptMessage(await requireKey(), JSON.stringify(list));
    localStorage.setItem(storage, ciphertext);
    cache = { userId: user.id, list };
    window.dispatchEvent(new Event(CONNECTORS_UPDATED_EVENT));
    return list;
  });
}

export function snapshotTools(tools: McpTool[]): UserConnectorTool[] {
  return tools.map((t) => ({
    name: t.name,
    title: t.title ?? t.annotations?.title,
    description: t.description,
    inputSchema: t.inputSchema,
    readOnly: t.annotations?.readOnlyHint === true,
  }));
}

// Takes the token lock and re-reads the stored grant, so tabs never refresh the same grant twice.
async function refreshToken(id: string, staleToken: string): Promise<string | null> {
  return withLock(`${STORAGE_PREFIX}token:${id}`, async () => {
    const connector = (await loadConnectors({ fresh: true })).find((c) => c.id === id);
    if (!connector?.oauth || connector.signedOut) return null;
    if (connector.oauth.accessToken !== staleToken && !isExpiring(connector.oauth)) return connector.oauth.accessToken;
    const info = CONNECTOR_CATALOG.find((entry) => entry.id === connector.catalogId);
    const grant = await refreshGrant(connector.oauth, oauthRoute(info, connector.route));
    await mutate((list) => list.map((c) => (c.id !== id ? c : grant ? { ...c, oauth: grant } : { ...c, signedOut: true })));
    return grant?.accessToken ?? null;
  });
}

function oauthRoute(info: ConnectorInfo | undefined, route: ConnectorRoute): ConnectorRoute {
  return info?.oauthInEnclave ? "server" : route;
}

export async function serverFor(connector: UserConnector): Promise<McpServer | null> {
  const { id, url, route, oauth } = connector;
  if (!oauth) return { url, route, token: connector.token };
  if (connector.signedOut) return null;
  const token = isExpiring(oauth) ? await refreshToken(id, oauth.accessToken) : oauth.accessToken;
  return token ? { url, route, token, refreshToken: () => refreshToken(id, token) } : null;
}

export async function addConnector(input: {
  name: string;
  url: string;
  route: ConnectorRoute;
  token?: string;
}): Promise<UserConnector> {
  const token = input.token?.trim() || undefined;
  const tools = await listTools({ url: input.url, route: input.route, token });
  const connector: UserConnector = {
    id: crypto.randomUUID(),
    name: input.name,
    url: input.url,
    route: input.route,
    token,
    tools: snapshotTools(tools),
    addedAt: new Date().toISOString(),
  };
  await mutate((list) => [...list, connector]);
  return connector;
}

function catalogAddress(info: ConnectorInfo, address: string | undefined): string {
  if (!info.setup || !("urlPlaceholder" in info.setup)) return info.url;
  try {
    const url = new URL(address?.trim() ?? "");
    if (url.protocol === "https:" && !url.username && !url.password && !url.hash) return url.href;
  } catch {}
  throw new Error("Enter the MCP server's HTTPS address.");
}

async function connectorTools(server: McpServer, api?: ConnectorApi, verify = false): Promise<McpTool[]> {
  if (!api) return listTools(server);
  if (isGoogleConnector(api)) return googleTools(api);
  const { microsoftTools, verifyMicrosoftConnection } = await import("@/lib/connectors/microsoftGraph");
  if (verify) await verifyMicrosoftConnection(server, api);
  return microsoftTools(api);
}

export async function connectCatalogConnector(input: {
  info: ConnectorInfo;
  route: ConnectorRoute;
  setup?: ConnectorSetup;
  signal: AbortSignal;
  popup?: Window;
}): Promise<UserConnector[]> {
  const { info, route, signal, setup, popup } = input;
  const serverSetup = setup && "address" in setup ? setup : undefined;
  const url = catalogAddress(info, serverSetup?.address);
  const token = serverSetup?.token.trim() || undefined;
  if (info.setup && "tokenLabel" in info.setup && !token) throw new Error("Enter a token to connect this server.");
  const credentials = setup && "clientId" in setup ? { clientId: setup.clientId.trim(), clientSecret: setup.clientSecret.trim() } : undefined;
  if (info.setup && "oauth" in info.setup && (!credentials?.clientId || !credentials.clientSecret)) {
    throw new Error("Enter the OAuth client ID and client secret from your Box admin.");
  }
  if (!token && !popup) throw new Error("Open the sign-in window to connect this app.");
  const existing = (await loadConnectors({ fresh: true })).find((c) => c.catalogId === info.id);
  signal.throwIfAborted();
  const oauth = !token && popup ? await signIn({
    name: info.name, serverUrl: url, route: oauthRoute(info, route), app: info.app, api: info.api, scopes: info.scopes, registration: info.registration,
    previous: existing?.url === url ? existing.oauth : undefined, credentials, popup, signal,
  }) : undefined;
  signal.throwIfAborted();
  const server = { url, route, token: oauth?.accessToken ?? token };
  const tools = await connectorTools(server, info.api, true);
  let googleAccountId: string | undefined;
  if (info.api === "docs") {
    const account = await googleRequest(server, "https://www.googleapis.com/drive/v3/about?fields=user(permissionId)") as { user?: { permissionId?: string } };
    googleAccountId = account.user?.permissionId;
    if (!googleAccountId) throw new Error("Google didn't identify this Drive account. Try connecting again.");
  }
  signal.throwIfAborted();
  return mutate((list) => {
    signal.throwIfAborted();
    const current = list.find((c) => c.catalogId === info.id);
    const connector: UserConnector = {
      id: current?.id ?? crypto.randomUUID(),
      catalogId: info.id,
      api: info.api,
      googleAccountId,
      name: info.name,
      url,
      route,
      oauth,
      token,
      tools: snapshotTools(tools),
      addedAt: current?.addedAt ?? new Date().toISOString(),
      documents: googleAccountId && googleAccountId === current?.googleAccountId ? current.documents : undefined,
    };
    return current ? list.map((c) => c.id === current.id ? connector : c) : [...list, connector];
  });
}

export async function updateConnector(id: string, patch: Partial<Pick<UserConnector, "name" | "route" | "tools">>): Promise<UserConnector[]> {
  return mutate((list) => list.map((c) => (c.id === id ? { ...c, ...patch } : c)));
}

export async function refreshConnectorTools(id: string): Promise<UserConnector[]> {
  const connector = (await loadConnectors()).find((c) => c.id === id);
  const server = connector && (await serverFor(connector));
  if (!server) return loadConnectors();
  const tools = await connectorTools(server, connector.api);
  return updateConnector(id, { tools: snapshotTools(tools) });
}

export async function saveGoogleDocument(connectorId: string, artifactId: string, document: GoogleDocument): Promise<void> {
  await mutate((list) => {
    const connector = list.find((c) => c.id === connectorId && c.api === "docs");
    if (!connector) throw new Error("This Google Docs connection was removed. Connect it again before saving.");
    return list.map((c) => c.id === connectorId ? { ...c, documents: { ...c.documents, [artifactId]: document } } : c);
  });
}

export async function removeConnector(id: string): Promise<UserConnector[]> {
  const removed = (await loadConnectors()).find((c) => c.id === id);
  if (removed) forgetServer({ url: removed.url, token: removed.oauth?.accessToken ?? removed.token });
  return mutate((list) => list.filter((c) => c.id !== id));
}
