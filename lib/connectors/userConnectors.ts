import { decryptMessage, encryptMessage } from "@/lib/account/crypto";
import { getUser, onSessionCleared, requireAesKey } from "@/lib/account/session";
import { forgetServer, listTools, type McpServer, type McpTool } from "@/lib/connectors/mcpClient";
import { isExpiring, type OAuthGrant, refreshGrant, signIn, type SignInWindow } from "@/lib/connectors/mcpOAuth";
import {
  CONNECTOR_CATALOG,
  type ConnectorApi,
  type ConnectorInfo,
  type ConnectorRoute,
  type ConnectorSetup,
  isGoogleConnector,
} from "@/lib/connectors/connectors";
import { googleRequest, googleTools } from "@/lib/connectors/googleWorkspace";
import { connectorsChanged } from "@/lib/core/events";

// Connectors and their OAuth grants are never synced to the backend.

const STORAGE_PREFIX = "karui-connectors:";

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

// Another tab may have refreshed a token: OAuth servers rotate refresh tokens, and writing back a stale one
// would revoke the whole sign-in.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key?.startsWith(STORAGE_PREFIX)) cache = null;
  });
}

function storageKey(): string | null {
  const user = getUser();
  return user ? `${STORAGE_PREFIX}${user.id}` : null;
}

function isConnector(value: unknown): value is UserConnector {
  const connector = value as UserConnector | null;
  return (
    !!connector &&
    typeof connector.id === "string" &&
    typeof connector.name === "string" &&
    typeof connector.url === "string" &&
    Array.isArray(connector.tools)
  );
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
      const key = await requireAesKey();
      const parsed: unknown = JSON.parse(await decryptMessage(key, stored));
      if (Array.isArray(parsed)) list = parsed.filter(isConnector);
    }
  } catch {
    list = [];
  }
  cache = { userId: user.id, list };
  return list;
}

async function mutate(change: (list: UserConnector[]) => UserConnector[]): Promise<UserConnector[]> {
  const user = getUser();
  const storage = storageKey();
  if (!user || !storage) throw new Error("You're signed out.");

  return withLock(storage, async () => {
    const list = change(await loadConnectors({ fresh: true }));
    const key = await requireAesKey();
    const ciphertext = await encryptMessage(key, JSON.stringify(list));
    localStorage.setItem(storage, ciphertext);
    cache = { userId: user.id, list };
    connectorsChanged.emit();
    return list;
  });
}

export function snapshotTools(tools: McpTool[]): UserConnectorTool[] {
  return tools.map((tool) => ({
    name: tool.name,
    title: tool.title ?? tool.annotations?.title,
    description: tool.description,
    inputSchema: tool.inputSchema,
    readOnly: tool.annotations?.readOnlyHint === true,
  }));
}

async function refreshToken(id: string, staleToken: string): Promise<string | null> {
  return withLock(`${STORAGE_PREFIX}token:${id}`, async () => {
    const connector = (await loadConnectors({ fresh: true })).find((entry) => entry.id === id);
    if (!connector?.oauth || connector.signedOut) return null;
    if (connector.oauth.accessToken !== staleToken && !isExpiring(connector.oauth)) {
      return connector.oauth.accessToken;
    }

    const info = CONNECTOR_CATALOG.find((entry) => entry.id === connector.catalogId);
    const grant = await refreshGrant(connector.oauth, oauthRoute(info, connector.route));
    await mutate((list) =>
      list.map((entry) => {
        if (entry.id !== id) return entry;
        return grant ? { ...entry, oauth: grant } : { ...entry, signedOut: true };
      })
    );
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
  } catch {
  }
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
  popup?: SignInWindow;
}): Promise<UserConnector[]> {
  const { info, route, signal, setup, popup } = input;
  const serverSetup = setup && "address" in setup ? setup : undefined;
  const url = catalogAddress(info, serverSetup?.address);
  const token = serverSetup?.token.trim() || undefined;
  if (info.setup && "tokenLabel" in info.setup && !token) {
    throw new Error("Enter a token to connect this server.");
  }

  const credentials = setup && "clientId" in setup
    ? { clientId: setup.clientId.trim(), clientSecret: setup.clientSecret.trim() }
    : undefined;
  if (info.setup && "oauth" in info.setup && (!credentials?.clientId || !credentials.clientSecret)) {
    throw new Error("Enter the OAuth client ID and client secret from your Box admin.");
  }
  if (!token && !popup) throw new Error("Open the sign-in window to connect this app.");

  const connectors = await loadConnectors({ fresh: true });
  const existing = connectors.find((connector) => connector.catalogId === info.id);
  signal.throwIfAborted();
  let oauth: OAuthGrant | undefined;
  if (!token && popup) {
    oauth = await signIn({
      name: info.name,
      serverUrl: url,
      route: oauthRoute(info, route),
      app: info.app,
      api: info.api,
      scopes: info.scopes,
      registration: info.registration,
      previous: existing?.url === url ? existing.oauth : undefined,
      credentials,
      popup,
      signal,
    });
  }
  signal.throwIfAborted();

  const server = { url, route, token: oauth?.accessToken ?? token };
  const tools = await connectorTools(server, info.api, true);
  let googleAccountId: string | undefined;
  if (info.api === "docs") {
    const account = await googleRequest(
      server,
      "https://www.googleapis.com/drive/v3/about?fields=user(permissionId)",
    ) as { user?: { permissionId?: string } };
    googleAccountId = account.user?.permissionId;
    if (!googleAccountId) {
      throw new Error("Google didn't identify this Drive account. Try connecting again.");
    }
  }
  signal.throwIfAborted();

  return mutate((list) => {
    signal.throwIfAborted();
    const current = list.find((connector) => connector.catalogId === info.id);
    const sameGoogleAccount = !!googleAccountId && googleAccountId === current?.googleAccountId;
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
      documents: sameGoogleAccount ? current.documents : undefined,
    };
    if (!current) return [...list, connector];
    return list.map((entry) => (entry.id === current.id ? connector : entry));
  });
}

export async function updateConnector(
  id: string,
  patch: Partial<Pick<UserConnector, "name" | "route" | "tools">>,
): Promise<UserConnector[]> {
  return mutate((list) =>
    list.map((connector) => (connector.id === id ? { ...connector, ...patch } : connector))
  );
}

export async function refreshConnectorTools(id: string): Promise<UserConnector[]> {
  const connector = (await loadConnectors()).find((entry) => entry.id === id);
  const server = connector && (await serverFor(connector));
  if (!server) return loadConnectors();
  const tools = await connectorTools(server, connector.api);
  return updateConnector(id, { tools: snapshotTools(tools) });
}

export async function saveGoogleDocument(
  connectorId: string,
  artifactId: string,
  document: GoogleDocument,
): Promise<void> {
  await mutate((list) => {
    const connector = list.find((entry) => entry.id === connectorId && entry.api === "docs");
    if (!connector) {
      throw new Error("This Google Docs connection was removed. Connect it again before saving.");
    }
    return list.map((entry) =>
      entry.id === connectorId
        ? { ...entry, documents: { ...entry.documents, [artifactId]: document } }
        : entry
    );
  });
}

export async function removeConnector(id: string): Promise<UserConnector[]> {
  const removed = (await loadConnectors()).find((connector) => connector.id === id);
  if (removed) {
    forgetServer({ url: removed.url, token: removed.oauth?.accessToken ?? removed.token });
  }
  return mutate((list) => list.filter((connector) => connector.id !== id));
}
