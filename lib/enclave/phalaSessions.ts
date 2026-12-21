import { onSessionCleared } from "@/lib/account/session";
import { API_URL, apiFetch, apiJSON } from "@/lib/core/api";
import { tinfoilFingerprint } from "@/lib/enclave/tinfoilVerifier";

const TINFOIL_VERIFIER = "private-ai-verifier/tinfoil/v1";
const TINFOIL_ORIGIN = "https://inference.tinfoil.sh";

interface ChannelBinding {
  type?: string;
  origin?: string;
  spki_sha256?: string;
}

interface ModelRoute {
  // The hosts this request may run on. The encryption covers them, so they are chosen before it.
  sessionIds: string[];
  // True when this browser checked the hosts itself, not only the gateway.
  tinfoil: boolean;
}

const routes = new Map<string, { route: ModelRoute; staleAfter: number }>();
const pending = new Map<string, Promise<ModelRoute>>();

onSessionCleared(() => {
  routes.clear();
  pending.clear();
});

// The record comes through our API, so its id is recomputed: a record whose id is its own hash can't be swapped.
async function routesToVerifiedTinfoil(id: string, fingerprint: string): Promise<boolean> {
  const response = await apiFetch(`${API_URL}/api/phala/sessions/${id}`);
  if (!response.ok) throw new Error("Could not fetch Phala's verified hosts");
  const record = (await response.json()) as { api_version?: string; verifier_id?: string; channel_binding?: ChannelBinding[] };
  const { computeSessionId, checkSessionApiVersion } = await import("@phala/aci-verifier");
  if ((await computeSessionId(record)) !== id || !checkSessionApiVersion({ api_version: record.api_version ?? "" })) return false;
  return (
    record.verifier_id === TINFOIL_VERIFIER &&
    (record.channel_binding ?? []).some(
      (b) => b.type === "tls_spki_sha256" && b.origin === TINFOIL_ORIGIN && b.spki_sha256?.toLowerCase() === fingerprint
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

// Longer than an ordinary read: when a host's session ends, the backend holds the lookup until Phala publishes the next.
const ROUTE_TIMEOUT_MS = 60_000;

async function findRoute(model: string): Promise<{ route: ModelRoute; staleAfter: number }> {
  const asked = Date.now();
  const found = await apiJSON<{ session_ids: string[]; tinfoil: boolean; max_age: number }>(
    `/api/phala/route?model=${encodeURIComponent(model)}`,
    { signal: AbortSignal.timeout(ROUTE_TIMEOUT_MS) }
  );
  return {
    route: { sessionIds: found.tinfoil ? await verifiedTinfoilHosts(found.session_ids) : found.session_ids, tinfoil: found.tinfoil },
    staleAfter: asked + found.max_age * 1000,
  };
}

// The prewarm and a send that starts before it finishes share one lookup.
export function modelRoute(model: string): Promise<ModelRoute> {
  const known = routes.get(model);
  if (known && known.staleAfter > Date.now()) return Promise.resolve(known.route);
  const running = pending.get(model);
  if (running) return running;

  // Forgetting drops a lookup from pending, so one that started before a 412 or a sign-out is not remembered.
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

// After a 412 the gateway has re-verified its hosts, and a failed host may have been replaced; the next send asks again.
export function forgetRoute(model: string): void {
  routes.delete(model);
  pending.delete(model);
}
