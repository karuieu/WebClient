import { onSessionCleared } from "@/lib/account/session";
import { API_URL, apiFetch, apiJSON } from "@/lib/core/api";
import { HttpError } from "@/lib/core/errors";
import { tinfoilFingerprint } from "@/lib/enclave/tinfoilVerifier";

const TINFOIL_VERIFIER = "private-ai-verifier/tinfoil/v1";
const TINFOIL_ORIGIN = "https://inference.tinfoil.sh";

interface ChannelBinding {
  type?: string;
  origin?: string;
  spki_sha256?: string;
}

interface SessionRecord {
  api_version?: string;
  verifier_id?: string;
  channel_binding?: ChannelBinding[];
}

export type ModelHost = "Phala" | "Privatemode" | "Tinfoil";

const HOSTS = new Map<string | undefined, ModelHost>([
  ["private-ai-verifier/phala-direct/v1", "Phala"],
  ["privatemode-proxy/co-deployed-contrast/v1", "Privatemode"],
  [TINFOIL_VERIFIER, "Tinfoil"],
]);

interface ModelRoute {
  // The hosts this request may run on. The encryption covers them, so they are chosen before it.
  sessionIds: string[];
  tinfoil: boolean;
}

const routes = new Map<string, { route: ModelRoute; staleAfter: number }>();
const pending = new Map<string, Promise<ModelRoute>>();

onSessionCleared(() => {
  routes.clear();
  pending.clear();
});

// The record comes through our API, so its id is recomputed: a record whose id is its own hash can't be
// swapped.
async function sessionRecord(id: string): Promise<SessionRecord | null> {
  const response = await apiFetch(`${API_URL}/api/phala/sessions/${id}`);
  if (!response.ok) throw new HttpError("Could not fetch Phala's verified hosts", response.status);

  const record = (await response.json()) as SessionRecord;
  const { computeSessionId, checkSessionApiVersion } = await import("@phala/aci-verifier");
  const computedId = await computeSessionId(record);
  return computedId === id && checkSessionApiVersion({ api_version: record.api_version ?? "" }) ? record : null;
}

async function routesToVerifiedTinfoil(id: string, fingerprint: string): Promise<boolean> {
  const record = await sessionRecord(id);
  if (!record) return false;
  const bindings = record.channel_binding ?? [];
  return (
    record.verifier_id === TINFOIL_VERIFIER &&
    bindings.some(
      (binding) =>
        binding.type === "tls_spki_sha256" &&
        binding.origin === TINFOIL_ORIGIN &&
        binding.spki_sha256?.toLowerCase() === fingerprint,
    )
  );
}

// Each Tinfoil release brings its router a new key, and Phala binds that key within minutes, so the router this
// browser checked earlier can be gone; then it checks the router that runs now.
async function verifiedTinfoilHosts(ids: string[]): Promise<string[]> {
  for (const recheck of [false, true]) {
    const fingerprint = await tinfoilFingerprint(recheck);
    const checked = await Promise.all(ids.map((id) => routesToVerifiedTinfoil(id, fingerprint)));
    const verified = ids.filter((_, i) => checked[i]);
    if (verified.length > 0) return verified;
    console.warn("[karui] Tinfoil hosts: none bound to the checked router", fingerprint);
  }
  throw new Error("Tinfoil's attestation didn't verify in your browser, so nothing was sent.");
}

// Longer than an ordinary read: when a host's session ends, the backend holds the lookup until Phala
// publishes the next.
const ROUTE_TIMEOUT_MS = 60_000;

async function findRoute(model: string): Promise<{ route: ModelRoute; staleAfter: number }> {
  const asked = Date.now();
  const found = await apiJSON<{ session_ids: string[]; tinfoil: boolean; max_age: number }>(
    `/api/phala/route?model=${encodeURIComponent(model)}`,
    { signal: AbortSignal.timeout(ROUTE_TIMEOUT_MS) },
  );
  const sessionIds = found.tinfoil ? await verifiedTinfoilHosts(found.session_ids) : found.session_ids;
  return {
    route: { sessionIds, tinfoil: found.tinfoil },
    staleAfter: asked + found.max_age * 1000,
  };
}

export function modelRoute(model: string): Promise<ModelRoute> {
  const known = routes.get(model);
  if (known && known.staleAfter > Date.now()) return Promise.resolve(known.route);
  const running = pending.get(model);
  if (running) return running;

  const lookup: Promise<ModelRoute> = findRoute(model)
    .then((found) => {
      if (pending.get(model) === lookup) routes.set(model, found);
      return found.route;
    })
    .finally(() => {
      if (pending.get(model) === lookup) pending.delete(model);
    });
  pending.set(model, lookup);
  return lookup;
}

// Whose machines the model runs on, or null when the pinned records don't name one host.
export async function modelHost(model: string): Promise<ModelHost | null> {
  const { sessionIds } = await modelRoute(model);
  const records = await Promise.all(sessionIds.map(sessionRecord));
  const hosts = new Set(records.map((record) => HOSTS.get(record?.verifier_id) ?? null));
  const [host] = hosts;
  return hosts.size === 1 ? host : null;
}

// After a 412 the gateway has re-verified its hosts, and a failed host may have been replaced; the next send
// asks again.
export function forgetRoute(model: string): void {
  routes.delete(model);
  pending.delete(model);
}
