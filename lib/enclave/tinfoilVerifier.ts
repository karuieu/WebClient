import type { AttestationBundle, AttestationDocument } from "@tinfoilsh/verifier";
import { API_URL, apiFetch } from "@/lib/core/api";
import { toHex } from "@/lib/enclave/hex";

// Phala's gateway forwards Heavy and the Gemma helper to Tinfoil's router. The browser checks that router
// itself: AMD's report, measured against a Sigstore-signed release of this repo. The pieces come through /api/tinfoil
// under the app's CSP; they are signed, so the relay can withhold them but not forge them.
const CONFIG_REPO = "tinfoilsh/confidential-model-router";
const SNP_FORMAT = "https://tinfoil.sh/predicate/sev-snp-guest/v2";
const RELAY = `${API_URL}/api/tinfoil`;
const VERIFIED_FOR_SECONDS = 3600;

function nowSeconds(): number {
  return Date.now() / 1000;
}

export interface TinfoilRouter {
  fingerprint: string;
  release: string;
}

let verified: (TinfoilRouter & { staleAfter: number }) | null = null;
let pending: Promise<string> | null = null;

async function relay(path: string): Promise<Response> {
  const response = await apiFetch(`${RELAY}${path}`);
  if (!response.ok) throw new Error(`Tinfoil's attestation answered ${response.status}`);
  return response;
}

async function gunzip(base64: string): Promise<Uint8Array> {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export function vcekPath(report: Uint8Array): string {
  const view = new DataView(report.buffer, report.byteOffset, report.byteLength);
  const version = view.getUint32(0, true);
  const family = view.getUint8(0x188);
  const model = view.getUint8(0x189);

  let product: string | null;
  if (version === 2 || (family === 0x19 && model === 0x11)) {
    product = "Genoa";
  } else if (family === 0x19 && model === 0x01) {
    product = "Milan";
  } else if (family === 0x1a && model === 0x02) {
    product = "Turin";
  } else {
    product = null;
  }
  if (!product) throw new Error("Tinfoil runs on a processor Karui doesn't know");

  const tcb = view.getBigUint64(0x180, true);
  const spl = (shift: bigint) => Number((tcb >> shift) & 0xffn);
  const chip = toHex(report.slice(0x1a0, 0x1e0));
  const splParameters = `blSPL=${spl(0n)}&teeSPL=${spl(8n)}&snpSPL=${spl(48n)}&ucodeSPL=${spl(56n)}`;
  return `/vcek/v1/${product}/${chip}?${splParameters}`;
}

async function signedRelease(): Promise<{ tag: string; digest: string; sigstoreBundle: unknown }> {
  const releaseResponse = await relay(`/repos/${CONFIG_REPO}/releases/latest`);
  const { tag_name: tag } = (await releaseResponse.json()) as { tag_name: string };

  const hashResponse = await relay(`/${CONFIG_REPO}/releases/download/${tag}/tinfoil.hash`);
  const digest = (await hashResponse.text()).trim();

  const attestationResponse = await relay(`/repos/${CONFIG_REPO}/attestations/sha256:${digest}`);
  const sigstore = (await attestationResponse.json()) as {
    attestations?: { bundle?: unknown }[];
  };
  const sigstoreBundle = sigstore.attestations?.[0]?.bundle;
  if (!sigstoreBundle) throw new Error("Tinfoil's release has no Sigstore signature");
  return { tag, digest, sigstoreBundle };
}

async function vcekBase64(attestationBody: string): Promise<string> {
  const report = await gunzip(attestationBody);
  const vcek = await (await relay(vcekPath(report))).arrayBuffer();
  return btoa(String.fromCharCode(...new Uint8Array(vcek)));
}

async function assembleBundle(): Promise<AttestationBundle & { releaseTag: string }> {
  const attestation = relay("/.well-known/tinfoil-attestation").then(
    (response) => response.json() as Promise<{ format: string; body: string }>,
  );
  const [document, enclaveCert, release, vcek] = await Promise.all([
    attestation,
    relay("/.well-known/tinfoil-certificate").then(async (response) => {
      return ((await response.json()) as { certificate: string }).certificate;
    }),
    signedRelease(),
    attestation.then((doc) => vcekBase64(doc.body)),
  ]);
  if (document.format !== SNP_FORMAT) {
    throw new Error("Tinfoil sent an attestation format Karui doesn't know");
  }
  return {
    domain: "inference.tinfoil.sh",
    enclaveAttestationReport: document as AttestationDocument,
    digest: release.digest,
    releaseTag: release.tag,
    sigstoreBundle: release.sigstoreBundle,
    vcek,
    enclaveCert,
  };
}

async function verifyTinfoil(): Promise<string> {
  try {
    const { Verifier } = await import("@tinfoilsh/verifier");
    const bundle = await assembleBundle();
    const result = await new Verifier({ configRepo: CONFIG_REPO }).verifyBundle(bundle);
    if (!result.tlsPublicKeyFingerprint) throw new Error("no TLS key in the attestation");
    verified = {
      fingerprint: result.tlsPublicKeyFingerprint.toLowerCase(),
      release: bundle.releaseTag,
      staleAfter: nowSeconds() + VERIFIED_FOR_SECONDS,
    };
    return verified.fingerprint;
  } catch (error) {
    console.warn("[karui] Tinfoil attestation:", error);
    throw new Error("Tinfoil's attestation didn't verify in your browser, so nothing was sent.");
  }
}

// SHA-256 of the TLS key of Tinfoil's verified router. Checking a session's channel binding against it is what ties
// the gateway's route to this verification.
export function tinfoilFingerprint(recheck = false): Promise<string> {
  if (!recheck && verified && verified.staleAfter > nowSeconds()) {
    return Promise.resolve(verified.fingerprint);
  }
  if (!pending) {
    const run = verifyTinfoil().finally(() => {
      if (pending === run) pending = null;
    });
    pending = run;
  }
  return pending;
}

export function verifiedTinfoilRouter(): TinfoilRouter | null {
  return verified;
}

export function tinfoilReleaseUrl(release: string): string {
  return `https://github.com/${CONFIG_REPO}/releases/tag/${release}`;
}
