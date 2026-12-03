import { onSessionCleared } from "@/lib/account/session";
import { API_URL, apiFetch } from "@/lib/core/api";
import { tinfoilFingerprint } from "@/lib/enclave/tinfoilVerifier";

const TINFOIL_VERIFIER = "private-ai-verifier/tinfoil/v1";
const TINFOIL_ORIGIN = "https://inference.tinfoil.sh";
// A session this close to expiring may be gone when the request lands; the proxy uses the same margin.
const EXPIRY_MARGIN_SECONDS = 120;

// The proxy never sends these models to Tinfoil, so only for them may "no Tinfoil host" be remembered. Any other model
// can get a host at any moment, and this browser must check it before the proxy uses it.
const NEVER_ON_TINFOIL = new Set(["z-ai/glm-5.3-flash", "phala/glm-5.3-uncensored", "phala/deepseek-v4.1-flash-1017-uncensored"]);
const NO_HOST_SECONDS = 600;

interface ListedSession {
  session_id: string;
  verifier_id: string;
  expires_at: number;
}

interface ChannelBinding {
  type?: string;
  origin?: string;
  spki_sha256?: string;
}

interface Pin {
  ids: string[];
  staleAfter: number;
}

const pinned = new Map<string, Pin>();
const pending = new Map<string, Promise<string[]>>();

onSessionCleared(() => {
  pinned.clear();
  pending.clear();
});

async function getJson<T>(path: string): Promise<T> {
  const response = await apiFetch(`${API_URL}/api/phala${path}`);
  if (!response.ok) throw new Error("Could not fetch Phala's verified hosts");
  return (await response.json()) as T;
}

// The record comes through our API, so its id is recomputed: a record whose id is its own hash can't be swapped.
async function routesToVerifiedTinfoil(id: string, fingerprint: string): Promise<boolean> {
  const record = await getJson<{ api_version?: string; verifier_id?: string; channel_binding?: ChannelBinding[] }>(`/sessions/${id}`);
  const { computeSessionId, checkSessionApiVersion } = await import("@phala/aci-verifier");
  if ((await computeSessionId(record)) !== id || !checkSessionApiVersion({ api_version: record.api_version ?? "" })) return false;
  return (
    record.verifier_id === TINFOIL_VERIFIER &&
    (record.channel_binding ?? []).some(
      (b) => b.type === "tls_spki_sha256" && b.origin === TINFOIL_ORIGIN && b.spki_sha256?.toLowerCase() === fingerprint
    )
  );
}

async function verifySessions(model: string): Promise<Pin> {
  const now = Date.now() / 1000;
  const { sessions } = await getJson<{ sessions?: ListedSession[] }>(`/sessions?model=${encodeURIComponent(model)}`);
  const live = (sessions ?? []).filter((s) => s.verifier_id === TINFOIL_VERIFIER && s.expires_at > now + EXPIRY_MARGIN_SECONDS);
  if (live.length === 0) return { ids: [], staleAfter: NEVER_ON_TINFOIL.has(model) ? now + NO_HOST_SECONDS : now };

  const fingerprint = await tinfoilFingerprint();
  const checked = await Promise.all(live.map(async (s) => ((await routesToVerifiedTinfoil(s.session_id, fingerprint)) ? s : null)));
  const verified = checked.filter((s): s is ListedSession => s !== null);
  if (verified.length === 0) throw new Error("Tinfoil's attestation didn't verify in your browser, so nothing was sent.");

  return {
    ids: verified.map((s) => s.session_id),
    staleAfter: Math.min(...verified.map((s) => s.expires_at)) - EXPIRY_MARGIN_SECONDS,
  };
}

// Empty when the gateway has no Tinfoil host for the model; the proxy then picks one.
// The prewarm and a send that starts before it finishes share one lookup.
export function tinfoilSessionIds(model: string): Promise<string[]> {
  const pin = pinned.get(model);
  if (pin && pin.staleAfter > Date.now() / 1000) return Promise.resolve(pin.ids);
  const running = pending.get(model);
  if (running) return running;

  // Forgetting drops a lookup from pending, so one that started before a 412 or a sign-out pins nothing.
  const lookup: Promise<string[]> = verifySessions(model)
    .then((found) => {
      if (pending.get(model) === lookup) pinned.set(model, found);
      return found.ids;
    })
    .finally(() => {
      if (pending.get(model) === lookup) pending.delete(model);
    });
  pending.set(model, lookup);
  return lookup;
}

// After a 412 the gateway has re-verified its hosts; the next send picks fresh sessions.
export function forgetTinfoilSessions(model: string): void {
  pinned.delete(model);
  pending.delete(model);
}
